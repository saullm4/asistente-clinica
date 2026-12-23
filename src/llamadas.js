// Lo que la asistente de voz (ElevenLabs o Cartesia) puede hacer con la agenda durante una llamada.
// Cada ruta es una herramienta del agente; las definiciones están en agente/agente.js.
import crypto from "node:crypto";
import express from "express";
import * as agenda from "./agenda.js";
import * as db from "./db.js";
import { normalizarTelefono } from "./telefonos.js";
import { puedeRecordarA } from "./recordatorios.js";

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

// Coincide si dio nombre y al menos un apellido de como quedó apuntada la cita.
function mismoNombre(dicho, guardado) {
  const a = new Set(palabras(dicho)), b = palabras(guardado);
  return b.filter((p) => a.has(p)).length >= Math.min(2, b.length);
}

// Una cita solo se le muestra a quien llama desde el número con que la hizo,
// o a quien sabe ese número y el nombre completo.
async function citasDeQuienLlama({ quien_llama, telefono, nombre }) {
  const desde = normalizarTelefono(quien_llama), dicho = normalizarTelefono(telefono);
  const propias = desde ? await agenda.citasDe(desde) : [];
  const otras = dicho && dicho !== desde && nombre ? (await agenda.citasDe(dicho)).filter((c) => mismoNombre(nombre, c.nombre)) : [];
  return [...propias, ...otras];
}
const NO_ENCONTRADA = { error: "No encontré una cita con esos datos. Pide el número de celular y el nombre completo con que se hizo." };
const paraVoz = (c) => ({ ...c, folio_para_dictar: c.folio.split("").join(" ") });

async function consultarHorarios(b) {
  const servicio = agenda.buscarServicio(limpio(b.servicio, 80));
  if (!servicio) return { error: `Falta saber el servicio. Opciones: ${agenda.clinica.servicios.map((s) => s.nombre).join(", ")}` };
  const fecha = limpio(b.fecha, 10);
  const r = await agenda.horariosDisponibles(fecha, servicio.nombre);
  if (r.error || r.horarios.length) return r;
  const hoy = agenda.ahoraLocal().fecha;
  const otro = await agenda.siguienteDiaConLugar(fecha < hoy ? agenda.sumarDias(hoy, -1) : fecha, servicio.nombre);
  return { ...r, siguiente_dia_con_lugar: otro ? { fecha: otro.fecha, dia: otro.dia, horarios: otro.horarios } : null };
}

async function agendarCita(b) {
  const nombre = limpio(b.nombre, 80);
  const telefono = normalizarTelefono(b.telefono) || (limpio(b.telefono, 40) ? "" : normalizarTelefono(b.quien_llama));
  if (nombre.length < 2) return { error: "Falta el nombre del paciente." };
  if (!telefono) return { error: "El número de celular no está completo. Pídelo otra vez, son 10 dígitos." };
  const r = await agenda.agendar({
    telefono, nombre, servicio: limpio(b.servicio, 80), fecha: limpio(b.fecha, 10), hora: hora24(b.hora),
    notas: limpio(b.notas, 200), canal: "llamada", llamadaId: limpio(b.llamada_id, 80) || null,
  });
  return r.ok ? { ok: true, cita: paraVoz(r.cita), telefono_guardado: telefono.slice(-10), recordatorio_por_whatsapp: puedeRecordarA(telefono) } : r;
}

async function buscarCitas(b) {
  const citas = await citasDeQuienLlama(b);
  return citas.length ? { citas: citas.map((c) => paraVoz(agenda.resumen(c))) } : NO_ENCONTRADA;
}

const conCita = (accion) => async (b) => {
  const cita = (await citasDeQuienLlama(b)).find((c) => c.id === String(b.folio ?? "").replace(/\D/g, ""));
  if (!cita) return NO_ENCONTRADA;
  const r = await accion(cita, b);
  return r.cita ? { ...r, cita: paraVoz(r.cita) } : r;
};
const cancelarCita = conCita((c) => agenda.cancelar({ telefono: c.telefono, id: c.id }));
const cambiarCita = conCita((c, b) => agenda.reagendar({ telefono: c.telefono, id: c.id, fecha: limpio(b.fecha, 10), hora: hora24(b.hora) }));

async function dejarRecado(b) {
  const telefono = normalizarTelefono(b.telefono) || normalizarTelefono(b.quien_llama);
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
