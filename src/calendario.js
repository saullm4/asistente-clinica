// Mantiene iguales la agenda y el Google Calendar de la clínica.
// - Cada cita es un evento con id "cita" + folio. En "sinc" se anota la hora que la agenda mandó por última vez:
//   si el evento ya no está a esa hora, alguien lo movió en Google; si la cita ya no está a esa hora, cambió en la agenda.
// - Lo demás que haya en el calendario cuenta como ocupado y no se ofrece.
// La agenda manda: si Google falla se sigue agendando, y lo pendiente se vuelve a intentar.
import * as google from "./google.js";
import * as db from "./db.js";
import { puedeMandarA } from "./sms.js";

const CADA_MS = Number(process.env.GOOGLE_CADA_MS) || 60 * 1000; // leer Google no despierta la base
const CONCILIAR_MS = 30 * 60 * 1000;
const DIA = 864e5, ATRAS = DIA, ADELANTE = 62 * DIA;
const ESPERA_LLAMADA_MS = 2500; // alguien está esperando en el teléfono

const folioDe = (id) => /^cita(\d{6})$/.exec(id)?.[1];
const ms = (x) => Date.parse(x?.dateTime ?? "");
const finDe = (c) => Date.parse(c.inicioUTC) + c.duracion * 60000;

let agenda = null, pacientes = null; // se reciben al iniciar: agenda.js también usa este archivo
let copia = null; // última lectura buena: { desde, hasta, eventos, leida }
let problema = google.falta, conectado = false;

export const estado = () => (google.activado ? { conectado, problema: problema || null } : null);
let fallas = 0;
async function resultado(error) {
  if (error && error.estado === undefined) return console.error("[google]", error); // no fue Google, sino la base
  fallas = error ? fallas + 1 : 0;
  // Un tropiezo suelto se arregla solo en el siguiente intento; se avisa si sigue o si Google rechazó la petición.
  if (error && fallas < 3 && !(error.estado >= 400 && error.estado < 429)) return console.error("[google]", error.message);
  const igual = conectado === !error && problema === (error?.message ?? "");
  problema = error?.message ?? "";
  conectado = !error;
  if (igual) return;
  console[problema ? "error" : "log"](`[google] ${problema || "calendario conectado"}`);
  if (problema) await db.registrarEvento("error", `Google Calendar: ${problema}`).catch(() => {});
}

// ---------- Leer lo ocupado ----------
let leyendo = null, fallo = 0;
function leer(espera) {
  return (leyendo ??= (async () => {
    const t = Date.now(), desde = t - ATRAS, hasta = t + ADELANTE;
    const eventos = await google.eventosEntre(new Date(desde).toISOString(), new Date(hasta).toISOString(), espera);
    return (copia = { desde, hasta, eventos, leida: t });
  })().finally(() => { leyendo = null; }));
}

// Una cita nuestra ya ocupa su lugar en la agenda. Solo cuenta aquí si en Google la movieron o la alargaron.
const retocada = (e) => { const p = e.extendedProperties?.private; return ms(e.start) !== Date.parse(p?.sinc ?? "") || ms(e.end) > Date.parse(p?.fin ?? ""); };
const ocupa = (e) => e.status !== "cancelled" && e.transparency !== "transparent" && (!folioDe(e.id) || retocada(e))
  && !e.attendees?.some((a) => a.self && a.responseStatus === "declined");

// Lo que el doctor anotó en su calendario entre dos momentos, con la misma forma que los horarios bloqueados.
// "fresco" se usa justo antes de guardar una cita. Si Google no contesta a tiempo se usa lo último que se leyó.
export async function ocupadosEntre(desde, hasta, { fresco = false } = {}) {
  if (!google.activado || google.falta) return [];
  const a = Date.parse(desde), b = Date.parse(hasta);
  let eventos = copia?.eventos ?? [];
  if (Date.now() - fallo > 15000) try {
    if (b > Date.now() + ADELANTE) eventos = await google.eventosEntre(desde, hasta, ESPERA_LLAMADA_MS);
    else {
      if (fresco || !copia || Date.now() - copia.leida > 2 * CADA_MS) await leer(ESPERA_LLAMADA_MS);
      eventos = copia.eventos;
    }
  } catch (e) {
    fallo = Date.now(); // un rato sin insistir: buscar lugar en varios días no debe esperar a Google cada vez
    console.error("[google] sin lectura nueva:", e.message);
  }
  return eventos.filter(ocupa).map((e) => ({
    // Los de todo el día traen solo la fecha y valen de medianoche a medianoche de la clínica.
    inicio: e.start.date ? agenda.aUTC(e.start.date, "00:00").toISOString() : new Date(ms(e.start)).toISOString(),
    fin: e.end.date ? agenda.aUTC(e.end.date, "00:00").toISOString() : new Date(ms(e.end)).toISOString(),
    motivo: e.visibility === "private" || e.visibility === "confidential" ? "" : (e.summary || "").slice(0, 80),
    google: true, folio: folioDe(e.id),
  })).filter((x) => Date.parse(x.inicio) < b && Date.parse(x.fin) > a && x.fin > x.inicio);
}

// ---------- Pasar las citas a Google ----------
const horario = (c) => ({
  start: { dateTime: c.inicioUTC, timeZone: agenda.clinica.zona_horaria },
  end: { dateTime: new Date(finDe(c)).toISOString(), timeZone: agenda.clinica.zona_horaria },
});
// "date: null" quita el "todo el día" si lo convirtieron en uno.
const reponer = (c) => { const h = horario(c); return { start: { ...h.start, date: null }, end: { ...h.end, date: null } }; };
const sinc = (c) => ({ extendedProperties: { private: { sinc: c.inicioUTC, fin: new Date(finDe(c)).toISOString() } } });
const evento = (c) => ({
  id: `cita${c.id}`, status: "confirmed", summary: `${c.nombre} · ${c.servicio}`, ...horario(c), ...sinc(c),
  description: [
    c.telefono.startsWith("sim-") ? "" : `Celular: +${c.telefono}`, `Folio: ${c.id}`, c.notas, "",
    `Si mueves este evento, la cita cambia de hora. Si lo borras, se cancela. ${puedeMandarA(c.telefono) ? "Al paciente le llega un SMS." : `${agenda.clinica.asistente} no le avisa al paciente: llámale.`}`,
  ].filter((x, i) => x || i === 3).join("\n"),
});

// Deja igual una cita y su evento. Regresa sin hacer nada si ya coinciden.
async function igualar(c, e) {
  const id = `cita${c.id}`, vigente = finDe(c) > Date.now(), borrado = e?.status === "cancelled";
  if (c.estado === "cancelada") return e && !borrado ? google.borrarEvento(id) : undefined;
  if (!e) {
    if (!vigente) return;
    try { return await google.crearEvento(evento(c)); } catch (error) {
      if (error.estado !== 409) throw error;
      return igualar(c, await google.leerEvento(id)); // ya existía: alguien lo borró o lo movió muy lejos
    }
  }
  if (borrado) {
    if (vigente && (await agenda.cancelar({ telefono: c.telefono, id: c.id, desdeGoogle: true })).ok) pacientes?.avisarCancelacion(c.id);
    return;
  }
  const enGoogle = ms(e.start), enAgenda = Date.parse(c.inicioUTC), mandada = Date.parse(e.extendedProperties?.private?.sinc ?? "");
  if (enGoogle === enAgenda) return mandada === enAgenda ? undefined : google.cambiarEvento(id, sinc(c));
  if (mandada === enAgenda) { // lo movieron en Google
    const local = Number.isNaN(enGoogle) ? null : agenda.enLocal(new Date(enGoogle));
    const r = local ? await agenda.reagendar({ telefono: c.telefono, id: c.id, ...local, recepcion: { confirmado: true }, desdeGoogle: true }) : { error: "La cita necesita una hora." };
    if (r.ok) {
      pacientes?.confirmar(c.id);
      return google.cambiarEvento(id, sinc({ ...c, inicioUTC: new Date(enGoogle).toISOString() }));
    }
    await db.registrarEvento("error", `No se pudo mover en Google Calendar la cita de ${c.nombre} y regresó a su hora. ${r.error}`);
  }
  return google.cambiarEvento(id, { ...reponer(c), ...sinc(c) });
}

// Una cosa a la vez, para que dos cambios seguidos de la misma cita lleguen en orden.
let cola = Promise.resolve();
const enCola = (tarea) => (cola = cola.then(tarea).catch((e) => resultado(e)));

const pendientes = new Map(); // folio → la cita como quedó, hasta que Google la acepte
async function mandarUna(c) {
  const id = `cita${c.id}`;
  if (c.estado === "cancelada") return google.borrarEvento(id);
  try { await google.cambiarEvento(id, { ...evento(c), ...reponer(c), id: undefined }); } catch (e) {
    if (e.estado !== 404) throw e;
    await google.crearEvento(evento(c));
  }
}
async function mandar() {
  await todas([...pendientes], async ([folio, c]) => {
    try { await mandarUna(c); } catch (e) {
      if (![400, 409, 410].includes(e.estado)) throw e; // estos no se arreglan repitiendo: los ve el repaso completo
      console.error(`[google] cita ${folio}: ${e.message}`);
    }
    if (pendientes.get(folio) === c) pendientes.delete(folio);
  });
}
// Una que falle no detiene a las demás; al final se avisa del primer error.
async function todas(lista, tarea) {
  let error = null;
  for (const x of lista) try { await tarea(x); } catch (e) { error ??= e; }
  if (error) throw error;
}
// La agenda avisa aquí de cada cita nueva, movida o cancelada. No se espera a Google: quien llama ya tiene su cita.
export function avisar(cita) {
  if (!google.activado || google.falta) return;
  pendientes.set(cita.id, cita);
  enCola(mandar);
}

// ---------- Traer lo que cambiaron en Google ----------
const vistos = new Set(); // cambios ya atendidos, para no consultar la base cada minuto por lo mismo
async function revisar() {
  await mandar();
  const { eventos } = await leer();
  await todas(eventos, async (e) => {
    const folio = folioDe(e.id), marca = `${e.id} ${e.updated} ${e.status}`;
    if (!folio || vistos.has(marca)) return;
    if (e.status === "cancelled" || ms(e.start) !== Date.parse(e.extendedProperties?.private?.sinc ?? "")) {
      const c = await db.buscarCita(folio);
      if (c) await igualar(c, e);
    }
    vistos.add(marca);
  });
  await resultado();
}

// Repaso completo: al encender y cada media hora, por si algo no llegó (por ejemplo, un reinicio a medio envío).
async function conciliar() {
  await revisar();
  const { eventos } = await leer();
  const porId = new Map(eventos.map((e) => [e.id, e]));
  await todas(await db.citasDesde(new Date(Date.now() - ATRAS / 2).toISOString()), async (vieja) => {
    const e = porId.get(`cita${vieja.id}`);
    if (!e && vieja.estado === "cancelada") return;
    const c = await db.buscarCita(vieja.id); // pudo cambiar mientras se revisaban las demás
    if (c) await igualar(c, e);
  });
}

export function iniciar(laAgenda, avisos) {
  agenda = laAgenda;
  pacientes = avisos;
  if (!google.activado) return;
  if (google.falta) return console.error(`[google] ${google.falta}`);
  enCola(conciliar);
  let ocupada = false; // si Google tarda, no se amontonan lecturas
  setInterval(() => { if (!ocupada) { ocupada = true; enCola(revisar).finally(() => { ocupada = false; }); } }, CADA_MS);
  // Mismo horario que los recordatorios, para no despertar la base de noche (ver recordatorios.js).
  setInterval(() => { const { hora } = agenda.ahoraLocal(); if (hora >= "06:00" && hora < "22:00") enCola(conciliar); }, CONCILIAR_MS);
}
