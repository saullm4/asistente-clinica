// Lo que la asistente de voz (ElevenLabs o Cartesia) puede hacer con la agenda durante una llamada.
// Cada ruta es una herramienta del agente; las definiciones están en agente/agente.js.
import crypto from "node:crypto";
import express from "express";
import * as agenda from "./agenda.js";
import * as db from "./db.js";
import { digitosDictados, normalizarTelefono } from "./telefonos.js";
import { avisarCancelacion, confirmar, puedeRecordarA } from "./recordatorios.js";
import { puedeMandarA } from "./sms.js";

// ElevenLabs: aquí solo vive la huella (SHA-256) de su clave; la clave completa está guardada como secreto allá.
const HUELLA = process.env.LLAMADAS_CLAVE_SHA256 || agenda.clinica.llamadas_clave_sha256 || "";
// Cartesia: Render genera la clave en LLAMADAS_CLAVE_CARTESIA y se copia a la herramienta. Sin ella, o si es corta, no entra nadie por ahí.
const CLAVE_CARTESIA = (process.env.LLAMADAS_CLAVE_CARTESIA || "").trim();
const huella = (clave) => crypto.createHash("sha256").update(clave).digest();
const HUELLAS = [
  ...(/^[0-9a-f]{64}$/.test(HUELLA) ? [Buffer.from(HUELLA, "hex")] : []),
  ...(CLAVE_CARTESIA.length >= 20 ? [huella(CLAVE_CARTESIA)] : []),
];
function autorizada(req) {
  const clave = req.get("x-clave-llamadas") || /^Bearer\s+(\S+)$/i.exec(req.get("authorization") || "")?.[1];
  return Boolean(clave) && HUELLAS.some((h) => crypto.timingSafeEqual(huella(clave), h));
}

const limpio = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const hora24 = (v) => limpio(v, 5).replace(/^(\d):/, "0$1:");
const palabras = (nombre) => agenda.normalizar(nombre).split(/\s+/).filter(Boolean);

// En una llamada el mismo apellido se transcribe distinto cada vez: Méndez o Mendes, Yáñez o Llanes.
const sonido = (p) => p.replace(/h/g, "").replace(/v/g, "b").replace(/z|c(?=[eiy])/g, "s").replace(/qu|k/g, "c").replace(/ll/g, "y").replace(/(.)\1+/g, "$1");
function unaLetraDeDiferencia(a, b) {
  if (a.length > b.length) [a, b] = [b, a];
  if (b.length - a.length > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(a.length === b.length ? i + 1 : i) === b.slice(i + 1);
}
const suenaIgual = (a, b) => a === b || (Math.min(a.length, b.length) >= 5 && unaLetraDeDiferencia(a, b));

// Coincide si dio nombre y al menos un apellido de como quedó apuntada la cita.
function mismoNombre(dicho, guardado) {
  const a = [...new Set(palabras(dicho).map(sonido))], b = palabras(guardado).map(sonido);
  let iguales = 0;
  for (const p of b) {
    const i = a.findIndex((q) => suenaIgual(p, q));
    if (i >= 0) { a.splice(i, 1); iguales++; }
  }
  return b.length > 0 && iguales >= Math.min(2, b.length);
}

// Una cita solo se le muestra a quien llama desde el número con que la hizo (quien_llama, lo pone ElevenLabs),
// o a quien da el nombre completo junto con uno de estos datos: el celular, el folio o el número desde el que
// se hizo la llamada. llama_desde lo escribe la IA de Cartesia, así que nunca basta sin el nombre.
async function citasDeQuienLlama({ quien_llama, llama_desde, telefono, nombre, folio }) {
  const desde = normalizarTelefono(quien_llama);
  const citas = desde ? [...(await agenda.citasDe(desde)), ...(await agenda.citasLlamandoDesde(desde))] : [];
  if (limpio(nombre, 80)) {
    const otras = [];
    for (const t of new Set([normalizarTelefono(telefono), normalizarTelefono(llama_desde)].filter(Boolean)))
      otras.push(...(await agenda.citasDe(t)), ...(await agenda.citasLlamandoDesde(t)));
    const porFolio = soloFolio(folio) && (await db.buscarCita(soloFolio(folio)));
    if (porFolio?.estado === "confirmada") otras.push(porFolio);
    citas.push(...otras.filter((c) => mismoNombre(nombre, c.nombre)));
  }
  const hoy = agenda.ahoraLocal().fecha;
  return [...new Map(citas.map((c) => [c.id, c])).values()].filter((c) => c.fecha >= hoy).sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora));
}
const soloFolio = (v) => String(v ?? "").replace(/\D/g, "");
const NO_ENCONTRADA = { error: "No encontré una cita con esos datos. Pide el nombre completo con que se hizo y el folio o el celular, y busca otra vez. Si tampoco aparece, deja un recado que diga qué cita quiere cancelar o cambiar." };
const paraVoz = (c) => ({ ...c, folio_para_dictar: c.folio.split("").join(" ") });

// Las horas que conviene ofrecer, ya escritas como se dicen. Si la IA las escoge y las traduce de una lista en 24 horas,
// a veces se equivoca y se corrige en voz alta. prefiere: "HH:MM", mañana, mediodía, tarde o noche.
const PARTES = { manana: ["00:00", "11:59"], mediodia: ["12:00", "14:00"], tarde: ["12:00", "23:59"], noche: ["18:00", "23:59"] };
function queOfrecer(horarios, prefiere) {
  const pide = agenda.normalizar(limpio(prefiere, 20)), hora = /^\d{1,2}:\d\d$/.test(pide) ? hora24(pide) : "";
  const [de, a] = hora ? [hora, hora] : PARTES[pide] || ["00:00", "23:59"];
  const lejos = (h) => Math.max(0, agenda.enMinutos(de) - agenda.enMinutos(h), agenda.enMinutos(h) - agenda.enMinutos(a));
  const dentro = horarios.filter((h) => !lejos(h));
  const elegidas = dentro.length > 3 ? [dentro[0], dentro[dentro.length >> 1], dentro.at(-1)] : [...horarios].sort((x, y) => lejos(x) - lejos(y)).slice(0, 3);
  // Con una hora exacta libre basta con esa: las otras solo distraen.
  const horas = hora && dentro.length ? dentro : elegidas.sort();
  const dichas = horas.map(agenda.horaHablada);
  return {
    hay_lo_que_pidio: hora || PARTES[pide] ? dentro.length > 0 : undefined,
    ofrece: dichas.length > 1 ? `${dichas.slice(0, -1).join(", ")} o ${dichas.at(-1)}` : dichas[0],
    horas_ofrecidas: horas,
  };
}

async function consultarHorarios(b) {
  const servicio = agenda.buscarServicio(limpio(b.servicio, 80));
  if (!servicio) return { error: `Falta saber el servicio. Opciones: ${agenda.clinica.servicios.map((s) => s.nombre).join(", ")}` };
  const fecha = limpio(b.fecha, 10);
  const r = await agenda.horariosDisponibles(fecha, servicio.nombre);
  if (r.error) return r;
  if (r.horarios.length) return { ...queOfrecer(r.horarios, b.prefiere), ...r };
  const hoy = agenda.ahoraLocal().fecha;
  const otro = await agenda.siguienteDiaConLugar(fecha < hoy ? agenda.sumarDias(hoy, -1) : fecha, servicio.nombre);
  return { ...r, siguiente_dia_con_lugar: otro ? { fecha: otro.fecha, dia: otro.dia, ...queOfrecer(otro.horarios, b.prefiere), horarios: otro.horarios } : null };
}

const numeroDeOrigen = (b) => normalizarTelefono(b.quien_llama) || normalizarTelefono(b.llama_desde);

// El celular con que se guarda: el que dictó el paciente o, si no dictó ninguno, el número desde el que llama.
// Si dictó dígitos de más o de menos se pide otra vez, en lugar de adivinar cuáles sobran.
function celular(b) {
  const desde = numeroDeOrigen(b);
  if (!limpio(b.telefono, 40)) return desde ? { telefono: desde } : { error: "Falta el número de celular, son 10 dígitos." };
  const telefono = normalizarTelefono(b.telefono);
  if (!telefono || (!/^52\d{10}$/.test(telefono) && telefono !== desde)) return { error: "El número de celular no tiene 10 dígitos. Pide que lo repita completo y despacio." };
  // En Cartesia la IA copia el número del que llama y a veces cambia una cifra: si no lo dictó el paciente, no se guarda uno distinto.
  if (normalizarTelefono(b.llama_desde) && telefono !== desde && !limpio(b.telefono_dictado, 200))
    return { error: "Ese celular no es el número desde el que llama. Si el paciente lo dictó, manda también telefono_dictado con sus palabras. Si aceptó usar el número del que llama, deja telefono vacío." };
  const dictado = digitosDictados(limpio(b.telefono_dictado, 200));
  if (dictado && normalizarTelefono(dictado) !== telefono) {
    return { error: dictado.length === 10
      ? `Lo que dictó fue ${dictado.match(/../g).join(" ")}, no lo que mandaste. Confírmaselo antes de guardar.`
      : `El paciente dictó ${dictado.length} dígitos y deben ser 10. No adivines: pide que lo repita completo y despacio.` };
  }
  return { telefono };
}

async function agendarCita(b) {
  const nombre = limpio(b.nombre, 80);
  if (nombre.length < 2) return { error: "Falta el nombre del paciente." };
  const { telefono, error } = celular(b);
  if (error) return { error };
  const servicio = agenda.buscarServicio(limpio(b.servicio, 80));
  const piezas = /por pieza/i.test(servicio?.nota || "") ? Math.min(Math.max(Math.trunc(Number(b.piezas)) || 1, 1), 10) : 1;
  const notas = [piezas > 1 ? `${piezas} piezas` : "", limpio(b.notas, 200)].filter(Boolean).join(" · ");
  const r = await agenda.agendar({
    telefono, nombre, servicio: limpio(b.servicio, 80), fecha: limpio(b.fecha, 10), hora: hora24(b.hora),
    notas, piezas, canal: "llamada", llamadaId: limpio(b.llamada_id, 80) || null, llamadaDesde: numeroDeOrigen(b) || null,
  });
  if (r.ok) confirmar(r.cita.folio); // sin esperar: el paciente sigue en la línea
  return r.ok ? { ok: true, cita: paraVoz(r.cita), telefono_guardado: telefono.slice(-10), recordatorio_por_whatsapp: puedeRecordarA(telefono), confirmacion_por_sms: puedeMandarA(telefono) } : r;
}

async function buscarCitas(b) {
  const citas = await citasDeQuienLlama(b);
  return citas.length ? { citas: citas.map((c) => paraVoz(agenda.resumen(c))) } : NO_ENCONTRADA;
}

const conCita = (accion) => async (b) => {
  const cita = (await citasDeQuienLlama(b)).find((c) => c.id === soloFolio(b.folio));
  if (!cita) return NO_ENCONTRADA;
  const r = await accion(cita, b);
  return r.cita ? { ...r, cita: paraVoz(r.cita) } : r;
};
const cancelarActiva = conCita((c) => agenda.cancelar({ telefono: c.telefono, id: c.id }));
async function cancelarCita(b) {
  const r = await cancelarActiva(b);
  if (r.ok) {
    avisarCancelacion(r.cancelada.folio); // sin esperar: el paciente sigue en la línea
    return r;
  }
  // Si la petición se repite, o ya la había cancelado antes, no se le dice que no existe.
  const c = await db.buscarCita(soloFolio(b.folio));
  const suya = c?.estado === "cancelada" && (mismoNombre(limpio(b.nombre, 80), c.nombre) || (normalizarTelefono(b.quien_llama) && normalizarTelefono(b.quien_llama) === normalizarTelefono(c.telefono)));
  return suya ? { ok: true, ya_estaba_cancelada: true, cancelada: agenda.resumen(c) } : r;
}
const cambiarCita = conCita(async (c, b) => {
  const r = await agenda.reagendar({ telefono: c.telefono, id: c.id, fecha: limpio(b.fecha, 10), hora: hora24(b.hora) });
  if (!r.ok) return r;
  confirmar(c.id);
  return { ...r, confirmacion_por_sms: puedeMandarA(c.telefono) };
});

async function dejarRecado(b) {
  const telefono = normalizarTelefono(b.telefono) || numeroDeOrigen(b);
  const mensaje = limpio(b.mensaje, 300);
  if (!telefono) return { error: "Falta un número para regresarle la llamada, son 10 dígitos." };
  if (!mensaje) return { error: "Falta el motivo del recado." };
  await db.registrarEvento("recado", `Llamar a ${limpio(b.nombre, 80) || "cliente"} (${telefono.slice(-10)}): ${mensaje}`);
  return { ok: true };
}

export function crearLlamadas() {
  const rutas = express.Router();
  rutas.use((req, res, next) => (autorizada(req) ? next() : res.sendStatus(401)));
  const herramienta = (ruta, tarea) => rutas.post(ruta, async (req, res) => {
    try {
      const r = await tarea(req.body || {});
      console.log(`[llamada] ${ruta} ${r.error ? "→ " + r.error : "ok"}`);
      res.json(r);
    } catch (e) {
      console.error(`[llamada] ${ruta}`, e);
      res.status(500).json({ error: "La agenda no respondió. No se guardó ningún cambio." });
    }
  });
  herramienta("/horarios", consultarHorarios);
  herramienta("/agendar", agendarCita);
  herramienta("/buscar", buscarCitas);
  herramienta("/cancelar", cancelarCita);
  herramienta("/cambiar", cambiarCita);
  herramienta("/recado", dejarRecado);
  return rutas;
}
