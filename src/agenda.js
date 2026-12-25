// Lógica de agenda: horarios disponibles, agendar, cancelar y reagendar.
// Todo se calcula en la zona horaria de la clínica.
import fs from "node:fs";
import path from "node:path";
import * as db from "./db.js";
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

const aMin = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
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
function esFecha(f) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
}
function ocupa(cita) {
  const ini = aMin(cita.hora);
  return [ini, ini + cita.duracion];
}

export async function horariosDisponibles(fecha, servicioNombre, { ignorarCitaId } = {}) {
  if (!esFecha(fecha)) return { error: "Fecha inválida. Usa el formato AAAA-MM-DD." };
  const servicio = buscarServicio(servicioNombre) || clinica.servicios[0];
  const hoy = ahoraLocal();
  if (fecha < hoy.fecha) return { fecha, horarios: [], motivo: "Esa fecha ya pasó." };
  if (fecha > sumarDias(hoy.fecha, clinica.dias_maximos_para_agendar ?? 30))
    return { fecha, horarios: [], motivo: "Solo se puede agendar con un mes de anticipación como máximo." };
  if ((clinica.dias_cerrados || []).includes(fecha)) return { fecha, horarios: [], motivo: "La clínica está cerrada ese día." };
  const rango = clinica.horario[DIAS[diaSemana(fecha)]];
  if (!rango) return { fecha, horarios: [], motivo: `La clínica no abre los ${DIAS_BONITOS[diaSemana(fecha)]}.` };

  const paso = clinica.intervalo_minutos || 30;
  const [abre, cierra] = rango.map(aMin);
  const comida = clinica.comida ? clinica.comida.map(aMin) : null;
  const ocupadas = (await db.citasDeFecha(fecha)).filter((c) => c.id !== ignorarCitaId).map(ocupa);
  const minimo = fecha === hoy.fecha ? aMin(hoy.hora) + 60 : -1; // hoy: al menos 1 h de anticipación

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
  for (let i = 1; i <= 7; i++) {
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

export const citasDe = (telefono) => db.citasDeTelefonos(variantes(telefono));
export const citasLlamandoDesde = (telefono) => db.citasLlamandoDesde(variantes(telefono));

export async function agendar({ telefono, nombre, servicio, fecha, hora, notas, canal = "whatsapp", llamadaId = null, llamadaDesde = null, piezas = 1 }) {
  const s = buscarServicio(servicio);
  if (!s) return { error: `No existe el servicio "${servicio}". Servicios: ${clinica.servicios.map((x) => x.nombre).join(", ")}` };
  // Si la misma petición llega dos veces, se regresa la cita que ya quedó en lugar de decir "ocupado".
  const repetida = (await citasDe(telefono)).find((c) => c.fecha === fecha && c.hora === hora && c.servicio === s.nombre && normalizar(c.nombre) === normalizar(nombre));
  if (repetida) return { ok: true, cita: resumen(repetida) };
  const disp = await horariosDisponibles(fecha, s.nombre);
  if (disp.error) return disp;
  if (!disp.horarios.includes(hora)) return ocupado(fecha, hora, s.nombre);
  const cita = await db.agregarCita({
    id: await db.nuevoFolio(), telefono, nombre: nombre.trim(), servicio: s.nombre, precio: s.precio * piezas, duracion: s.duracion,
    fecha, hora, notas: notas || "", estado: "confirmada", canal, llamadaId, llamadaDesde,
    inicioUTC: aUTC(fecha, hora).toISOString(), creada: new Date().toISOString(), recordatorios: {},
  });
  if (!cita) return ocupado(fecha, hora, s.nombre); // alguien la ganó hace un instante
  await db.registrarEvento("cita_agendada", `${cita.nombre} · ${cita.servicio} · ${fechaBonita(fecha)} ${horaBonita(hora)}`);
  return { ok: true, cita: resumen(cita) };
}

const SIN_CITA = { error: "No encontré una cita activa con ese folio para este número." };
async function citaPropia(telefono, id) {
  const c = await db.buscarCita(String(id));
  const mismo = c && (c.telefono === telefono || (normalizarTelefono(telefono) && normalizarTelefono(c.telefono) === normalizarTelefono(telefono)));
  return mismo && c.estado === "confirmada" ? c : null;
}

export async function cancelar({ telefono, id }) {
  const c = await citaPropia(telefono, id);
  if (!c || !(await db.cancelarCita(c.id))) return SIN_CITA;
  await db.registrarEvento("cita_cancelada", `${c.nombre} · ${c.servicio} · ${fechaBonita(c.fecha)} ${horaBonita(c.hora)}`);
  return { ok: true, cancelada: resumen(c) };
}

export async function reagendar({ telefono, id, fecha, hora }) {
  const c = await citaPropia(telefono, id);
  if (!c) return SIN_CITA;
  const disp = await horariosDisponibles(fecha, c.servicio, { ignorarCitaId: c.id });
  if (disp.error) return disp;
  if (!disp.horarios.includes(hora)) return ocupado(fecha, hora, c.servicio, { ignorarCitaId: c.id });
  const nueva = await db.moverCita(c.id, { fecha, hora, inicioUTC: aUTC(fecha, hora).toISOString() });
  if (!nueva) return ocupado(fecha, hora, c.servicio, { ignorarCitaId: c.id });
  await db.registrarEvento("cita_reagendada", `${c.nombre} · de ${fechaBonita(c.fecha)} ${horaBonita(c.hora)} a ${fechaBonita(fecha)} ${horaBonita(hora)}`);
  return { ok: true, cita: resumen(nueva) };
}

export function resumen(c) {
  return {
    folio: c.id, paciente: c.nombre, servicio: c.servicio, precio: c.precio,
    fecha: c.fecha, hora: c.hora, cuando: `${fechaBonita(c.fecha)} a las ${horaBonita(c.hora)}`,
  };
}
