// Lógica de agenda: horarios disponibles, agendar, cancelar y reagendar.
// Todo se calcula en la zona horaria de la clínica.
import fs from "node:fs";
import path from "node:path";
import * as db from "./db.js";
import * as calendario from "./calendario.js";
import { puedeMandarA } from "./sms.js";
import { normalizarTelefono, variantes } from "./telefonos.js";

export const clinica = JSON.parse(
  fs.readFileSync(process.env.CLINICA_CONFIG || path.resolve("config/clinica.json"), "utf8"),
);
const TZ = clinica.zona_horaria || "America/Mexico_City";
const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const DIAS_BONITOS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

// ---------- Utilidades de fecha en la zona de la clínica ----------
function partes(date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}
export const ahoraLocal = () => partes(new Date());
export const enLocal = partes;

// Convierte fecha+hora local de la clínica a un Date real (UTC).
export function aUTC(fecha, hora) {
  const [y, m, d] = fecha.split("-").map(Number);
  const [h, mi] = hora.split(":").map(Number);
  const supuesto = Date.UTC(y, m - 1, d, h, mi);
  const vista = partes(new Date(supuesto));
  const [vy, vm, vd] = vista.fecha.split("-").map(Number);
  const [vh, vmi] = vista.hora.split(":").map(Number);
  const desfase = Date.UTC(vy, vm - 1, vd, vh, vmi) - supuesto;
  return new Date(supuesto - desfase);
}

export const enMinutos = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const aHora = (min) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
function diaSemana(fecha) {
  const [y, m, d] = fecha.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
export function sumarDias(fecha, n) {
  const [y, m, d] = fecha.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}
export function fechaBonita(fecha) {
  const [y, m, d] = fecha.split("-").map(Number);
  return `${DIAS_BONITOS[diaSemana(fecha)]} ${d} de ${MESES[m - 1]}`;
}
export function horaBonita(hora) {
  const [h, m] = hora.split(":").map(Number);
  const sufijo = h < 12 ? "a. m." : "p. m.";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${sufijo}`;
}
const HORAS = ["doce", "una", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once"];
const MINUTOS = { "00": "", 15: " y cuarto", 30: " y media", 45: " cuarenta y cinco" };
// Como se dice en voz alta: "a las cinco y media de la tarde".
export function horaHablada(hora) {
  const [hh, m] = hora.split(":"), h = Number(hh);
  const parte = h < 12 ? "de la mañana" : h === 12 ? "del día" : h < 19 ? "de la tarde" : "de la noche";
  return `a la${h % 12 === 1 ? "" : "s"} ${HORAS[h % 12]}${MINUTOS[m] ?? ` ${Number(m)}`} ${parte}`;
}

// ¿Había alguien en la clínica a esa hora? Sirve para contar las llamadas que nadie más habría contestado.
export function abierta(fecha, hora) {
  const rango = (clinica.dias_cerrados || []).includes(fecha) ? null : clinica.horario[DIAS[diaSemana(fecha)]];
  const enComida = clinica.comida && hora >= clinica.comida[0] && hora < clinica.comida[1];
  return Boolean(rango) && hora >= rango[0] && hora < rango[1] && !enComida;
}

// Calendario de los próximos días para que la IA no se equivoque con fechas.
export function calendarioProximosDias(n = 14) {
  const hoy = ahoraLocal().fecha;
  return Array.from({ length: n }, (_, i) => {
    const f = sumarDias(hoy, i);
    return `${f} = ${fechaBonita(f)}${i === 0 ? " (hoy)" : i === 1 ? " (mañana)" : ""}`;
  }).join("\n");
}

// ---------- Servicios ----------
export const normalizar = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
export function buscarServicio(nombre) {
  const n = normalizar(nombre || "");
  if (!n) return undefined;
  return (
    clinica.servicios.find((s) => normalizar(s.nombre) === n) ||
    clinica.servicios.find((s) => normalizar(s.nombre).includes(n) || n.includes(normalizar(s.nombre)))
  );
}

// ---------- Disponibilidad ----------
export function esFecha(f) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
}
const esHora = (h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h);
function ocupa(cita) {
  const ini = enMinutos(cita.hora);
  return [ini, ini + cita.duracion];
}

// Lo que recepción bloqueó ese día y lo que el doctor tiene en Google Calendar, en minutos desde la medianoche.
async function bloqueosDe(fecha, { fresco, ignorarCitaId } = {}) {
  const dia = [aUTC(fecha, "00:00").toISOString(), aUTC(sumarDias(fecha, 1), "00:00").toISOString()];
  const [cierres, enGoogle] = await Promise.all([db.cierresEntre(...dia), calendario.ocupadosEntre(...dia, { fresco })]);
  return [...cierres, ...enGoogle.filter((x) => !x.folio || x.folio !== ignorarCitaId)].map((x) => {
    const a = partes(new Date(x.inicio)), b = partes(new Date(x.fin));
    return { ...x, tramo: [a.fecha < fecha ? 0 : enMinutos(a.hora), b.fecha > fecha ? 1440 : enMinutos(b.hora)] };
  });
}

export async function horariosDisponibles(fecha, servicioNombre, { ignorarCitaId, recepcion = false, fresco = false } = {}) {
  if (!esFecha(fecha)) return { error: "Fecha inválida. Usa el formato AAAA-MM-DD." };
  const servicio = buscarServicio(servicioNombre) || clinica.servicios[0];
  const hoy = ahoraLocal();
  if (fecha < hoy.fecha) return { fecha, horarios: [], motivo: "Esa fecha ya pasó." };
  if (!recepcion && fecha > sumarDias(hoy.fecha, clinica.dias_maximos_para_agendar ?? 30))
    return { fecha, horarios: [], motivo: "Solo se puede agendar con un mes de anticipación como máximo." };
  if ((clinica.dias_cerrados || []).includes(fecha)) return { fecha, horarios: [], motivo: "La clínica está cerrada ese día." };
  const rango = clinica.horario[DIAS[diaSemana(fecha)]];
  if (!rango) return { fecha, horarios: [], motivo: `La clínica no abre los ${DIAS_BONITOS[diaSemana(fecha)]}.` };

  const paso = clinica.intervalo_minutos || 30;
  const [abre, cierra] = rango.map(enMinutos);
  const comida = clinica.comida ? clinica.comida.map(enMinutos) : null;
  const [citas, bloqueos] = await Promise.all([db.citasDeFecha(fecha), bloqueosDe(fecha, { fresco, ignorarCitaId })]);
  const ocupadas = [...citas.filter((c) => c.id !== ignorarCitaId).map(ocupa), ...bloqueos.map((x) => x.tramo)];
  const minimo = fecha === hoy.fecha ? enMinutos(hoy.hora) + (recepcion ? 0 : 60) : -1; // hoy: al menos 1 h de anticipación, salvo en recepción

  const horarios = [];
  for (let t = abre; t + servicio.duracion <= cierra; t += paso) {
    const fin = t + servicio.duracion;
    if (t < minimo) continue;
    if (comida && t < comida[1] && fin > comida[0]) continue;
    if (ocupadas.some(([a, b]) => t < b && fin > a)) continue;
    horarios.push(aHora(t));
  }
  return {
    fecha, dia: fechaBonita(fecha), servicio: servicio.nombre, precio: servicio.precio, nota_precio: servicio.nota, duracion_min: servicio.duracion,
    horarios, motivo: horarios.length ? undefined : "Ya no hay espacios ese día.",
  };
}

// El primer día con espacio después de una fecha, para no hacer que el cliente adivine.
export async function siguienteDiaConLugar(fecha, servicio) {
  for (let i = 1; i <= 31; i++) { // un mes, por si hay vacaciones bloqueadas
    const d = await horariosDisponibles(sumarDias(fecha, i), servicio);
    if (d.horarios?.length) return d;
  }
  return null;
}

// ---------- Acciones ----------
const ocupado = async (fecha, hora, servicio, opciones) => {
  const disp = await horariosDisponibles(fecha, servicio, opciones);
  return { error: `Las ${hora} ya no está disponible el ${fechaBonita(fecha)}.`, horarios_disponibles: (disp.horarios || []).slice(0, 12) };
};

// Por qué no se puede usar esa hora, o null si se puede. Sofía solo da las horas libres de la lista.
// Recepción puede poner cualquier hora (con aviso si está bloqueada o fuera de horario), menos encima de otra cita.
async function impedimento(fecha, hora, servicio, { recepcion = null, ignorarCitaId } = {}) {
  if (!recepcion) {
    const disp = await horariosDisponibles(fecha, servicio.nombre, { ignorarCitaId, fresco: true });
    if (disp.error) return disp;
    return disp.horarios.includes(hora) ? null : ocupado(fecha, hora, servicio.nombre, { ignorarCitaId });
  }
  if (!esFecha(fecha)) return { error: "Falta la fecha." };
  if (!esHora(hora)) return { error: "Falta la hora." };
  const hoy = ahoraLocal().fecha;
  if (fecha < hoy) return { error: "Esa fecha ya pasó." };
  if (fecha > sumarDias(hoy, 366)) return { error: "Esa fecha está a más de un año. Revisa el año." };
  const ini = enMinutos(hora), fin = ini + servicio.duracion;
  if (fin > 1440) return { error: "La cita terminaría después de la medianoche." };
  const [citas, bloqueos] = await Promise.all([db.citasDeFecha(fecha), bloqueosDe(fecha, { fresco: true, ignorarCitaId })]);
  const otra = citas.find((c) => c.id !== ignorarCitaId && ini < ocupa(c)[1] && fin > ocupa(c)[0]);
  if (otra) return { error: `No se guardó: choca con la cita de ${otra.nombre} (${horaBonita(otra.hora)} a ${horaBonita(aHora(ocupa(otra)[1]))}). Elige otra hora.` };
  if (recepcion.confirmado) return null;
  const bloqueo = bloqueos.find((x) => ini < x.tramo[1] && fin > x.tramo[0]);
  if (bloqueo) return { aviso: `Ese horario está ${bloqueo.google ? "ocupado en Google Calendar" : "bloqueado"}${bloqueo.motivo ? ` (${bloqueo.motivo})` : ""}.` };
  const rango = (clinica.dias_cerrados || []).includes(fecha) ? null : clinica.horario[DIAS[diaSemana(fecha)]];
  if (!rango) return { aviso: "La clínica no abre ese día." };
  if (ini < enMinutos(rango[0]) || fin > enMinutos(rango[1])) return { aviso: "Queda fuera del horario de la clínica." };
  if (clinica.comida && ini < enMinutos(clinica.comida[1]) && fin > enMinutos(clinica.comida[0])) return { aviso: "Se cruza con la hora de comida." };
  return null;
}

export const citasDe = (telefono) => db.citasDeTelefonos(variantes(telefono));
export const citasLlamandoDesde = (telefono) => db.citasLlamandoDesde(variantes(telefono));

export async function agendar({ telefono, nombre, servicio, fecha, hora, notas, canal = "whatsapp", llamadaId = null, llamadaDesde = null, piezas = 1, recepcion = null }) {
  const s = buscarServicio(servicio);
  if (!s) return { error: `No existe el servicio "${servicio}". Servicios: ${clinica.servicios.map((x) => x.nombre).join(", ")}` };
  // Si la misma petición llega dos veces, se regresa la cita que ya quedó en lugar de decir "ocupado".
  const repetida = (await citasDe(telefono)).find((c) => c.fecha === fecha && c.hora === hora && c.servicio === s.nombre && normalizar(c.nombre) === normalizar(nombre));
  if (repetida) return { ok: true, cita: resumen(repetida) };
  const no = await impedimento(fecha, hora, s, { recepcion });
  if (no) return no;
  const cita = await db.agregarCita({
    id: await db.nuevoFolio(), telefono, nombre: nombre.trim(), servicio: s.nombre, precio: s.precio * piezas, duracion: s.duracion,
    fecha, hora, notas: notas || "", estado: "confirmada", canal, llamadaId, llamadaDesde,
    inicioUTC: aUTC(fecha, hora).toISOString(), creada: new Date().toISOString(), recordatorios: {},
  }, { sobreCierre: Boolean(recepcion?.confirmado) });
  if (!cita) return ocupado(fecha, hora, s.nombre); // alguien la ganó hace un instante
  calendario.avisar(cita);
  await db.registrarEvento("cita_agendada", `${cita.nombre} · ${cita.servicio} · ${fechaBonita(fecha)} ${horaBonita(hora)}${recepcion ? " · anotada en recepción" : ""}`);
  return { ok: true, cita: resumen(cita) };
}

const SIN_CITA = { error: "No encontré una cita activa con ese folio para este número." };
async function citaPropia(telefono, id) {
  const c = await db.buscarCita(String(id));
  const mismo = c && (c.telefono === telefono || (normalizarTelefono(telefono) && normalizarTelefono(c.telefono) === normalizarTelefono(telefono)));
  return mismo && c.estado === "confirmada" ? c : null;
}

const desdeCalendar = (telefono) => ` · desde Google Calendar${puedeMandarA(telefono) ? "" : ", falta avisarle al paciente"}`;

export async function cancelar({ telefono, id, desdeGoogle = false }) {
  const c = await citaPropia(telefono, id);
  const cancelada = c && (await db.cancelarCita(c.id));
  if (!cancelada) return SIN_CITA;
  if (!desdeGoogle) calendario.avisar(cancelada);
  await db.registrarEvento("cita_cancelada", `${c.nombre} · ${c.servicio} · ${fechaBonita(c.fecha)} ${horaBonita(c.hora)}${desdeGoogle ? desdeCalendar(c.telefono) : ""}`);
  return { ok: true, cancelada: resumen(c) };
}

export async function reagendar({ telefono, id, fecha, hora, recepcion = null, desdeGoogle = false }) {
  const c = await citaPropia(telefono, id);
  if (!c) return SIN_CITA;
  const no = await impedimento(fecha, hora, { nombre: c.servicio, duracion: c.duracion }, { recepcion, ignorarCitaId: c.id });
  if (no) return no;
  const nueva = await db.moverCita(c.id, { fecha, hora, inicioUTC: aUTC(fecha, hora).toISOString() }, { sobreCierre: Boolean(recepcion?.confirmado) });
  if (!nueva) return ocupado(fecha, hora, c.servicio, { ignorarCitaId: c.id });
  if (!desdeGoogle) calendario.avisar(nueva);
  await db.registrarEvento("cita_reagendada", `${c.nombre} · de ${fechaBonita(c.fecha)} ${horaBonita(c.hora)} a ${fechaBonita(fecha)} ${horaBonita(hora)}${desdeGoogle ? desdeCalendar(c.telefono) : ""}`);
  return { ok: true, cita: resumen(nueva) };
}

// ---------- Horarios bloqueados por recepción ----------
export async function bloquearHorario({ desde, hasta, motivo }) {
  if (!esFecha(desde?.fecha) || !esFecha(hasta?.fecha) || !esHora(desde.hora) || !(esHora(hasta.hora) || hasta.hora === "24:00")) return { error: "Faltan la fecha y la hora." };
  const inicio = aUTC(desde.fecha, desde.hora);
  const fin = hasta.hora === "24:00" ? aUTC(sumarDias(hasta.fecha, 1), "00:00") : aUTC(hasta.fecha, hasta.hora);
  if (fin <= inicio) return { error: "El final debe ser después del inicio." };
  if (fin <= new Date()) return { error: "Ese horario ya pasó." };
  if (fin - inicio > 366 * 864e5) return { error: "Se puede bloquear un año como máximo." };
  const cierre = await db.agregarCierre({ inicio: inicio.toISOString(), fin: fin.toISOString(), motivo });
  await db.registrarEvento("horario_bloqueado", describirCierre(cierre));
  // Las citas que ya estaban ahí no se cancelan solas: se avisa cuántas son para que recepción hable con esos pacientes.
  const dentro = (await db.citasDesde(new Date(inicio - 864e5).toISOString())).filter((c) => {
    const ini = Date.parse(c.inicioUTC);
    return c.estado === "confirmada" && ini < fin && ini + c.duracion * 60000 > inicio;
  });
  return { ok: true, citasDentro: dentro.length };
}

export async function desbloquearHorario(id) {
  const cierre = await db.quitarCierre(id);
  if (!cierre) return { error: "Ese bloqueo ya no existe." };
  await db.registrarEvento("horario_desbloqueado", describirCierre(cierre));
  return { ok: true };
}

const describirCierre = (x) => [cuandoCierra(x), x.motivo].filter(Boolean).join(" · ");
export function cuandoCierra({ inicio, fin }) {
  const a = partes(new Date(inicio)), b = partes(new Date(fin));
  const ultimo = b.hora === "00:00" ? sumarDias(b.fecha, -1) : b.fecha; // hasta medianoche = todo ese día
  if (a.hora === "00:00" && b.hora === "00:00") return a.fecha === ultimo ? `${fechaBonita(a.fecha)} · todo el día` : `${fechaBonita(a.fecha)} al ${fechaBonita(ultimo)}`;
  const hastaHora = b.hora === "00:00" ? "medianoche" : horaBonita(b.hora);
  return a.fecha === ultimo ? `${fechaBonita(a.fecha)} · ${horaBonita(a.hora)} a ${hastaHora}` : `${fechaBonita(a.fecha)} ${horaBonita(a.hora)} al ${fechaBonita(ultimo)} ${hastaHora}`;
}

export function resumen(c) {
  return {
    folio: c.id, paciente: c.nombre, servicio: c.servicio, precio: c.precio,
    fecha: c.fecha, hora: c.hora, cuando: `${fechaBonita(c.fecha)} a las ${horaBonita(c.hora)}`,
  };
}
