// Solicitudes de reservación y recados que toma la asistente del hotel, y el panel donde recepción los atiende.
// Va en su propia tabla y con sus propias claves: no se mezcla con las citas de la clínica.
import crypto from "node:crypto";
import express from "express";
import * as db from "./db.js";
import { ahoraLocal, fechaBonita, normalizar, sumarDias } from "./agenda.js";
import { normalizarTelefono, variantes } from "./telefonos.js";

// Render genera las dos. La primera se pega como Bearer token en la herramienta de Cartesia; la segunda abre el panel del hotel.
const CLAVE = (process.env.HOTEL_CLAVE || "").trim();
const CLAVE_PANEL = (process.env.HOTEL_PANEL_CLAVE || "").trim();
const huella = (v) => crypto.createHash("sha256").update(v).digest();
const coincide = (dicha, buena, minimo) => buena.length >= minimo && crypto.timingSafeEqual(huella(dicha || ""), huella(buena));

const limpio = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const digitos = (v) => String(v ?? "").replace(/\D/g, "").slice(0, 12);
const entero = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };
const palabras = (nombre) => normalizar(nombre).split(/\s+/).filter(Boolean);
function mismoNombre(dicho, guardado) {
  const a = new Set(palabras(dicho)), b = palabras(guardado);
  return b.filter((p) => a.has(p)).length >= Math.min(2, b.length);
}
const CAMAS = { una_cama_doble: "una cama doble", dos_camas_dobles: "dos camas dobles", sin_preferencia: "sin preferencia de cama" };
const fechaValida = (f) => /^\d{4}-\d\d-\d\d$/.test(f) && !Number.isNaN(Date.parse(f)) && sumarDias(f, 0) === f;
const NO_ENCONTRADA = { error: "No encontré una solicitud con esos datos. Pide el celular y el nombre completo con que se hizo. Si no aparece, toma un recado." };

// Lo que se le regresa a Sofía: corto y listo para decirse.
const paraVoz = (s) => ({
  solicitud_id: s.id, nombre: s.nombre, llegada: fechaBonita(s.llegada), salida: fechaBonita(sumarDias(s.llegada, s.noches)),
  noches: s.noches, personas: s.personas, cama: CAMAS[s.cama], habitaciones: s.habitaciones, estado: s.estado,
});

// Solo ve o cambia una solicitud quien la hizo en esta misma llamada, o quien sabe el celular y el nombre completo.
const vigente = (s) => s.tipo === "reservacion" && s.estado === "activa" && sumarDias(s.llegada, s.noches) >= ahoraLocal().fecha;
async function propias(b) {
  const llamada = limpio(b.llamada_id, 80), telefono = normalizarTelefono(b.telefono), nombre = limpio(b.nombre, 80);
  const todas = await db.solicitudesDe({ telefonos: telefono && nombre ? variantes(telefono) : [], llamadaId: llamada });
  return todas.filter((s) => vigente(s) && ((llamada && s.llamadaId === llamada) || mismoNombre(nombre, s.nombre)));
}

function revisar(b) {
  const nombre = limpio(b.nombre, 80), telefono = normalizarTelefono(b.telefono), llegada = limpio(b.llegada, 10);
  const noches = entero(b.noches, 1, 90), personas = entero(b.personas, 1, 200), habitaciones = entero(b.habitaciones ?? 1, 1, 100);
  const hoy = ahoraLocal().fecha;
  if (palabras(nombre).length < 2) return { error: "Falta el nombre con apellido." };
  if (!telefono) return { error: "El celular no está completo. Pídelo otra vez, son 10 dígitos." };
  if (!fechaValida(llegada)) return { error: "Falta la fecha de llegada, en formato AAAA-MM-DD." };
  if (llegada < hoy) return { error: `Esa fecha ya pasó, hoy es ${fechaBonita(hoy)} de ${hoy.slice(0, 4)}. Revisa el año o pregunta la fecha otra vez.` };
  if (llegada > sumarDias(hoy, 540)) return { error: "Esa fecha está demasiado lejos. Confirma el día, el mes y el año." };
  if (!noches) return { error: "Falta saber cuántas noches, de 1 a 90." };
  if (!personas) return { error: "Falta saber cuántas personas son." };
  if (!habitaciones) return { error: "Falta saber cuántas habitaciones necesita." };
  if (!Object.hasOwn(CAMAS, b.cama)) return { error: "Falta saber si prefiere una cama doble o dos." };
  return { datos: { nombre, telefono, llegada, noches, personas, habitaciones, cama: b.cama, notas: limpio(b.notas, 300) } };
}

const mismos = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);
const nueva = (datos, b) => ({ ...datos, id: null, estado: "activa", novedad: "nueva", atendida: false, llamadaId: limpio(b.llamada_id, 80) || null });

const acciones = {
  async guardar(b) {
    const r = revisar(b);
    if (r.error) return r;
    const llamada = limpio(b.llamada_id, 80);
    // Si la herramienta se repite en la misma llamada, no se duplica.
    const igual = llamada && (await db.solicitudesDe({ telefonos: [], llamadaId: llamada })).find((s) => vigente(s) && mismos(s, r.datos));
    return { ok: true, solicitud: paraVoz(igual || await db.guardarSolicitud({ ...nueva(r.datos, b), tipo: "reservacion" })) };
  },
  async buscar(b) {
    const lista = await propias(b);
    return lista.length ? { solicitudes: lista.slice(0, 5).map(paraVoz) } : NO_ENCONTRADA;
  },
  async cambiar(b) {
    const s = (await propias(b)).find((x) => x.id === digitos(b.solicitud_id));
    if (!s) return NO_ENCONTRADA;
    // Lo que no se menciona se queda como estaba; el nombre y el celular identifican la solicitud, no la cambian.
    const dicho = Object.fromEntries(["llegada", "noches", "personas", "habitaciones", "cama", "notas"].filter((k) => b[k] != null && b[k] !== "").map((k) => [k, b[k]]));
    const r = revisar({ ...s, ...dicho });
    if (r.error) return r;
    if (mismos(s, r.datos)) return { ok: true, solicitud: paraVoz(s) };
    const antes = `Antes: ${fechaBonita(s.llegada)}, ${s.noches} noches, ${s.personas} personas, ${CAMAS[s.cama]}`;
    // Si recepción todavía no la atiende, sigue siendo una solicitud nueva con los datos corregidos.
    const novedad = s.atendida || s.novedad === "cambio" ? { novedad: "cambio", antes: s.atendida ? antes : s.antes } : {};
    return { ok: true, solicitud: paraVoz(await db.guardarSolicitud({ ...s, ...r.datos, ...novedad, atendida: false })) };
  },
  async cancelar(b) {
    const s = (await propias(b)).find((x) => x.id === digitos(b.solicitud_id));
    if (!s) return NO_ENCONTRADA;
    return { ok: true, solicitud: paraVoz(await db.guardarSolicitud({ ...s, estado: "cancelada", novedad: "cancelación", atendida: false })) };
  },
  async recado(b) {
    const telefono = normalizarTelefono(b.telefono), mensaje = limpio(b.mensaje, 400);
    if (!telefono) return { error: "Falta un celular de 10 dígitos para que recepción se comunique." };
    if (!mensaje) return { error: "Falta el motivo del recado." };
    await db.guardarSolicitud({ ...nueva({ nombre: limpio(b.nombre, 80), telefono, mensaje }, b), tipo: "recado" });
    return { ok: true };
  },
};

export function rutasSolicitudes() {
  const rutas = express.Router();
  rutas.post("/solicitudes/:accion", async (req, res) => {
    const clave = /^Bearer\s+(\S+)$/i.exec(req.get("authorization") || "")?.[1];
    if (!coincide(clave, CLAVE, 20)) return res.sendStatus(401);
    const accion = Object.hasOwn(acciones, req.params.accion) && acciones[req.params.accion];
    if (!accion) return res.sendStatus(404);
    try {
      const r = await accion(req.body || {});
      console.log(`[hotel] ${req.params.accion} ${r.error ? "→ " + r.error : "ok"}`);
      res.json(r);
    } catch (e) {
      console.error(`[hotel] ${req.params.accion}`, e);
      res.status(500).json({ error: "No se guardó nada. Discúlpate y pide que llame directo a recepción." });
    }
  });

  const panel = express.Router();
  panel.use((req, res, next) => (coincide(req.get("x-clave"), CLAVE_PANEL, 8) ? next() : res.status(401).json({ error: "Clave incorrecta" })));
  panel.get("/", async (_req, res) => {
    const lista = await db.solicitudes(300);
    res.set("Cache-Control", "no-store").json({
      permanentes: db.permanente,
      solicitudes: lista.map(({ llamadaId, ...s }) => (s.tipo === "reservacion"
        ? { ...s, cama: CAMAS[s.cama], llega: fechaBonita(s.llegada), sale: fechaBonita(sumarDias(s.llegada, s.noches)) } : s)),
    });
  });
  panel.post("/:id/atendida", async (req, res) => {
    const s = await db.marcarSolicitud(req.params.id, Boolean(req.body?.atendida));
    res.status(s ? 200 : 404).json(s ? { ok: true } : { error: "No existe" });
  });
  rutas.use("/panel", panel);
  return rutas;
}
