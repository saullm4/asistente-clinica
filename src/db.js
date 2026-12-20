// Almacenamiento sencillo en un archivo JSON (data/db.json).
// Suficiente para un demo y para clínicas pequeñas. Para producción con mucho
// volumen, cámbialo por una base de datos (Postgres, Supabase, etc.).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
const FILE = path.join(DATA_DIR, "db.json");

const vacio = () => ({ citas: [], conversaciones: {}, eventos: [] });

let db = vacio();
try {
  db = { ...vacio(), ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
} catch {
  // primera vez: no existe el archivo
}

let pendiente = null;
function guardar() {
  // Agrupa escrituras seguidas en una sola.
  if (pendiente) return;
  pendiente = setTimeout(() => {
    pendiente = null;
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, FILE);
  }, 50);
}

export const nuevoId = () => crypto.randomBytes(3).toString("hex").toUpperCase();

// ---------- Citas ----------
export function todasLasCitas() {
  return db.citas;
}
export function citasActivas() {
  return db.citas.filter((c) => c.estado === "confirmada");
}
export function citasDePaciente(telefono) {
  return db.citas.filter((c) => c.telefono === telefono && c.estado === "confirmada");
}
export function buscarCita(id) {
  return db.citas.find((c) => c.id === String(id).toUpperCase());
}
export function agregarCita(cita) {
  db.citas.push(cita);
  guardar();
  return cita;
}
export function actualizarCita(id, cambios) {
  const c = buscarCita(id);
  if (!c) return null;
  Object.assign(c, cambios);
  guardar();
  return c;
}

// ---------- Conversaciones (solo texto, sin bloques internos) ----------
const MAX_TURNOS = 20; // mensajes recientes que se le mandan a la IA

export function historial(telefono) {
  return db.conversaciones[telefono]?.mensajes ?? [];
}
export function conversacion(telefono) {
  return db.conversaciones[telefono];
}
export function agregarMensaje(telefono, role, texto, extra = {}) {
  const conv = (db.conversaciones[telefono] ??= { telefono, nombre: null, mensajes: [], ultimoMensajePaciente: null });
  conv.mensajes.push({ role, content: texto, ts: new Date().toISOString() });
  if (conv.mensajes.length > 200) conv.mensajes.splice(0, conv.mensajes.length - 200);
  if (role === "user") conv.ultimoMensajePaciente = new Date().toISOString();
  Object.assign(conv, extra);
  guardar();
}
export function historialParaIA(telefono) {
  // Solo los últimos turnos, empezando siempre por un mensaje del paciente.
  const msgs = historial(telefono).slice(-MAX_TURNOS);
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  return msgs.map(({ role, content }) => ({ role, content }));
}
export function todasLasConversaciones() {
  return Object.values(db.conversaciones);
}
export function setPausaHumano(telefono, pausado) {
  const conv = (db.conversaciones[telefono] ??= { telefono, nombre: null, mensajes: [], ultimoMensajePaciente: null });
  conv.pausadoPorHumano = pausado;
  guardar();
}

// ---------- Bitácora (para el panel) ----------
export function registrarEvento(tipo, detalle) {
  db.eventos.unshift({ tipo, detalle, ts: new Date().toISOString() });
  db.eventos = db.eventos.slice(0, 300);
  guardar();
}
export function eventos() {
  return db.eventos;
}

export function borrarTodo() {
  db = vacio();
  guardar();
}
