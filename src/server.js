import "./env.js";
import express from "express";
import path from "node:path";
import * as db from "./db.js";
import * as agenda from "./agenda.js";
import * as wa from "./whatsapp.js";
import * as recordatorios from "./recordatorios.js";
import * as despierto from "./despierto.js";
import * as calendario from "./calendario.js";
import { responder, MODEL } from "./ia.js";
import { crearDemo } from "./demo.js";
import { crearLlamadas } from "./llamadas.js";
import { crearHotel } from "./hotel.js";
import { crearCorte, revisarTwilio } from "./corte.js";
import { acomodarNumero, conectarAudio, crearTelefono } from "./telefono.js";
import { mesValido, reporte, sospechosas } from "./registro.js";
import { normalizarTelefono } from "./telefonos.js";
import { pedirClave } from "./acceso.js";
import { excel, rangoInvalido } from "./exportar.js";
import { estadoEjemplo, excelEjemplo, reporteEjemplo, sospechosasEjemplo } from "./ejemplo.js";

const app = express();
const PORT = process.env.PORT || 3000;
// Con citas de verdad no hay clave por defecto: sin PANEL_CLAVE el panel no abre.
const CLAVE_PANEL = process.env.PANEL_CLAVE || (db.permanente ? null : "demo123");
// El simulador es público: con citas de verdad se apaga para que nadie llene la agenda desde ahí.
const SIMULADOR = process.env.SIMULADOR ? process.env.SIMULADOR === "si" : !db.permanente;

const conCuerpo = (req, _res, buf) => { req.rawBody = buf; };
app.use("/api/corte", express.json({ limit: "5mb", verify: conCuerpo })); // el aviso de fin de llamada trae toda la conversación
app.use(express.json({ limit: "1mb", verify: conCuerpo }));
app.use(express.static(path.resolve("public")));

app.get("/", (_req, res) => res.redirect("/panel.html"));
app.get("/salud", (_req, res) => res.json({ ok: true, clinica: agenda.clinica.nombre, whatsapp: wa.configurado, modelo: MODEL, citas: db.permanente ? "permanentes" : "temporales", google: calendario.estado()?.conectado ?? null }));

// ---------- Demos públicas de automatsol365.com ----------
app.use("/api/demo", crearDemo());

// ---------- Llamadas (agente de voz de ElevenLabs) ----------
app.use("/api/llamadas", crearLlamadas());

// ---------- Hotel: llamada de prueba, solicitudes y su panel (aparte de la clínica) ----------
app.use("/api/hotel", crearHotel());

// ---------- Tope de 6 minutos en llamadas por teléfono (aviso previo de Cartesia) ----------
app.use("/api/corte", crearCorte());

// ---------- Llamadas por teléfono sin eco (puente entre Twilio y Cartesia) ----------
app.use("/api/telefono", crearTelefono());

// ---------- Procesamiento de mensajes (uno a la vez por paciente) ----------
const colas = new Map();
const vistos = new Set();

function enCola(telefono, tarea) {
  const previa = colas.get(telefono) || Promise.resolve();
  const sig = previa.then(tarea, tarea).finally(() => { if (colas.get(telefono) === sig) colas.delete(telefono); });
  colas.set(telefono, sig);
  return sig;
}

// Para bitácora fuera de una petición: si la base falla, que no tumbe el servidor.
const anotar = (tipo, detalle) => db.registrarEvento(tipo, detalle).catch((e) => console.error("[bitácora]", e.message));

async function atender({ telefono, texto, nombre, messageId, enviar }) {
  await db.agregarMensaje(telefono, "user", texto, nombre);
  if ((await db.conversacion(telefono))?.pausadoPorHumano) {
    await db.registrarEvento("mensaje_para_humano", `${nombre || telefono}: ${texto.slice(0, 80)}`);
    return null; // el personal está atendiendo esta conversación
  }
  if (messageId) wa.marcarLeidoYEscribiendo(messageId);
  const t0 = Date.now();
  const r = await responder(telefono, texto, { nombrePerfil: nombre });
  await db.agregarMensaje(telefono, "assistant", r.texto);
  console.log(`[ia] ${telefono} · ${Date.now() - t0} ms · tokens entrada ${r.uso.entrada} (caché ${r.uso.cache}) salida ${r.uso.salida}`);
  if (enviar) await enviar(r.texto);
  return r;
}

// ---------- Webhook de WhatsApp ----------
// 1) Meta verifica la URL con un GET.
app.get("/webhook", (req, res) => {
  const ok = req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === process.env.WA_VERIFY_TOKEN;
  if (ok) return res.status(200).send(req.query["hub.challenge"]);
  res.sendStatus(403);
});

// 2) Meta manda cada mensaje con un POST. Contestamos 200 de inmediato y procesamos después.
app.post("/webhook", (req, res) => {
  if (!wa.firmaValida(req.rawBody, req.get("x-hub-signature-256"))) return res.sendStatus(401);
  res.sendStatus(200);
  for (const e of wa.estadosEntrega(req.body)) {
    if (e.errores.length) {
      const detalle = e.errores.map((x) => `${x.code} ${x.title}${x.error_data?.details ? " · " + x.error_data.details : ""}`).join(" | ");
      console.error(`[entrega] ${e.para} ${e.estado}: ${detalle}`);
      anotar("error", `WhatsApp no entregó a ${e.para}: ${detalle}`);
    } else console.log(`[entrega] ${e.para} ${e.estado}`);
  }
  for (const m of wa.mensajesEntrantes(req.body)) {
    if (vistos.has(m.id)) continue; // Meta a veces reintenta el mismo mensaje
    vistos.add(m.id);
    if (vistos.size > 5000) vistos.delete(vistos.values().next().value);
    const texto = m.texto ?? "[El paciente envió un archivo, audio o imagen que no puedo ver]";
    enCola(m.de, () =>
      atender({ telefono: m.de, texto, nombre: m.nombre, messageId: m.id, enviar: (t) => wa.enviarTexto(m.de, t) }),
    ).catch((e) => {
      console.error("[webhook]", e);
      anotar("error", `Mensaje de ${m.de}: ${e.message}`);
      wa.enviarTexto(m.de, `Perdón, tuve un problema técnico. Intenta de nuevo en un momento o llama al ${agenda.clinica.telefono_humano}.`).catch(() => {});
    });
  }
});

// ---------- Simulador web (para probar sin WhatsApp) ----------
app.use("/api/simular", (_req, res, next) => (SIMULADOR ? next() : res.status(403).json({ error: "El simulador está apagado porque esta agenda es real." })));
app.post("/api/simular", async (req, res) => {
  const { sesion, texto, nombre } = req.body || {};
  if (!sesion || !texto) return res.status(400).json({ error: "Falta sesion o texto" });
  const telefono = `sim-${String(sesion).replace(/[^a-z0-9]/gi, "").slice(0, 20)}`;
  try {
    const r = await enCola(telefono, () => atender({ telefono, texto: String(texto).slice(0, 2000), nombre }));
    res.json({ texto: r?.texto ?? null, acciones: r?.acciones ?? [], pausado: !r });
  } catch (e) {
    console.error("[simular]", e);
    res.status(500).json({ error: e.message });
  }
});
app.get("/api/simular/:sesion", async (req, res) => {
  const telefono = `sim-${String(req.params.sesion).replace(/[^a-z0-9]/gi, "").slice(0, 20)}`;
  res.json({ mensajes: await db.historial(telefono, 200) });
});

// ---------- API del panel (protegida con clave) ----------
const panel = express.Router();
panel.use(pedirClave(CLAVE_PANEL));

panel.get("/estado", async (_req, res) => {
  const hoy = agenda.ahoraLocal().fecha;
  const [citas, conversaciones, eventos, cierres] = await Promise.all([
    db.citasDesde(new Date(Date.now() - 30 * 864e5).toISOString()), db.conversaciones(), db.eventos(50),
    db.cierresEntre(new Date().toISOString(), new Date(Date.now() + 800 * 864e5).toISOString()),
  ]);
  const bloqueada = (c) => { const ini = Date.parse(c.inicioUTC); return cierres.some((x) => ini < Date.parse(x.fin) && ini + c.duracion * 60000 > Date.parse(x.inicio)); };
  res.json({
    clinica: { nombre: agenda.clinica.nombre, asistente: agenda.clinica.asistente },
    whatsapp: wa.configurado,
    permanentes: db.permanente,
    google: calendario.estado(),
    hoy,
    servicios: agenda.clinica.servicios.map((s) => ({ nombre: s.nombre, duracion: s.duracion, precio: s.precio })),
    citas: citas.map((c) => ({ ...c, cuando: `${agenda.fechaBonita(c.fecha)} · ${agenda.horaBonita(c.hora)}`, enBloqueo: bloqueada(c) })),
    cierres: cierres.map((x) => ({ ...x, cuando: agenda.cuandoCierra(x) })),
    conversaciones,
    eventos,
  });
});

const conMes = (tarea) => async (req, res) => (mesValido(req.params.mes) ? res.json(await tarea(req.params.mes)) : res.status(400).json({ error: "Mes inválido" }));
panel.get("/reporte/:mes", conMes(reporte));

const conExcel = (tarea) => async (req, res) => {
  const { desde, hasta } = req.query, error = rangoInvalido(desde, hasta);
  if (error) return res.status(400).json({ error });
  const archivo = await tarea(desde, hasta);
  res.set("Cache-Control", "no-store").attachment(`citas-${desde}-a-${hasta}.xlsx`).send(archivo);
};
panel.get("/excel", conExcel(excel));

// Bloquear siempre lo decide una persona: si la IA se equivoca, un paciente no se queda sin poder llamar.
panel.get("/sospechosas", async (_req, res) => res.json(await sospechosas()));
panel.post("/sospechosas/:id/descartar", async (req, res) => res.json({ ok: await db.descartarSospecha(req.params.id) }));
panel.post("/bloqueo/:tel", async (req, res) => {
  const telefono = normalizarTelefono(req.params.tel);
  if (!telefono) return res.status(400).json({ error: "Número inválido" });
  const bloquear = Boolean(req.body?.bloqueado);
  await (bloquear ? db.bloquear(telefono) : db.desbloquear(telefono));
  await db.registrarEvento(bloquear ? "numero_bloqueado" : "numero_desbloqueado", `+${telefono}`);
  res.json({ ok: true });
});

panel.post("/recordatorio/:id", async (req, res) => {
  const cita = await db.buscarCita(req.params.id);
  if (!cita) return res.status(404).json({ error: "No existe" });
  res.json(await recordatorios.enviarRecordatorio(cita, 1440, { forzar: true }));
});

// ---------- Citas que anota la recepción y horarios bloqueados ----------
// Todo pasa por la misma agenda que usa la asistente: si ella ganó la hora hace un segundo, aquí ya no se guarda.
const texto = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
panel.get("/horarios", async (req, res) => {
  res.json(await agenda.horariosDisponibles(texto(req.query.fecha, 10), texto(req.query.servicio, 80), { recepcion: true, ignorarCitaId: texto(req.query.cita, 10) }));
});
panel.post("/cita", async (req, res) => {
  const b = req.body || {}, nombre = texto(b.nombre, 80), telefono = normalizarTelefono(b.telefono);
  if (nombre.length < 2) return res.json({ error: "Falta el nombre del paciente." });
  if (!/^52\d{10}$/.test(telefono)) return res.json({ error: "El celular debe tener 10 dígitos." });
  const r = await agenda.agendar({
    nombre, telefono, servicio: texto(b.servicio, 80), fecha: texto(b.fecha, 10), hora: texto(b.hora, 5),
    canal: "recepcion", recepcion: { confirmado: b.confirmado === true },
  });
  if (r.ok) recordatorios.confirmar(r.cita.folio);
  res.json(r);
});
panel.post("/cita/:id/cambiar", async (req, res) => {
  const cita = await db.buscarCita(req.params.id);
  if (!cita) return res.status(404).json({ error: "No existe" });
  const b = req.body || {};
  const r = await agenda.reagendar({ telefono: cita.telefono, id: cita.id, fecha: texto(b.fecha, 10), hora: texto(b.hora, 5), recepcion: { confirmado: b.confirmado === true } });
  if (r.ok) recordatorios.confirmar(cita.id);
  res.json(r);
});
panel.post("/cierre", async (req, res) => {
  const { desde, hasta, motivo } = req.body || {};
  res.json(await agenda.bloquearHorario({ desde, hasta, motivo: texto(motivo, 80) }));
});
panel.post("/cierre/:id/quitar", async (req, res) => res.json(await agenda.desbloquearHorario(req.params.id)));

panel.post("/cita/:id/cancelar", async (req, res) => {
  const cita = await db.buscarCita(req.params.id);
  if (!cita) return res.status(404).json({ error: "No existe" });
  const r = await agenda.cancelar({ telefono: cita.telefono, id: cita.id });
  if (r.ok) recordatorios.avisarCancelacion(cita.id);
  res.json(r);
});

panel.post("/conversacion/:tel/pausa", async (req, res) => {
  await db.pausar(req.params.tel, Boolean(req.body?.pausado));
  res.json({ ok: true });
});

panel.post("/conversacion/:tel/responder", async (req, res) => {
  const texto = String(req.body?.texto || "").trim();
  if (!texto) return res.status(400).json({ error: "Texto vacío" });
  try {
    if (!req.params.tel.startsWith("sim-")) await wa.enviarTexto(req.params.tel, texto);
    await db.agregarMensaje(req.params.tel, "assistant", texto);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Solo limpia demos: las citas de un cliente real no se pueden borrar de golpe.
panel.post("/borrar-todo", async (_req, res) => {
  if (db.permanente) return res.status(403).json({ error: "No disponible con citas reales" });
  await db.borrarTodo();
  res.json({ ok: true });
});

app.use("/api/panel", panel);

// Panel con datos ficticios para enseñarlo: /panel.html?ejemplo
app.get("/api/ejemplo/estado", (_req, res) => res.json(estadoEjemplo()));
app.get("/api/ejemplo/sospechosas", (_req, res) => res.json(sospechosasEjemplo()));
app.get("/api/ejemplo/reporte/:mes", conMes(reporteEjemplo));
app.get("/api/ejemplo/excel", conExcel(excelEjemplo));

const servidor = app.listen(PORT, () => {
  console.log(`\n✅ Asistente de ${agenda.clinica.nombre} escuchando en http://localhost:${PORT}`);
  console.log(`   Panel:      http://localhost:${PORT}/panel.html  (clave: ${!CLAVE_PANEL ? "falta PANEL_CLAVE, el panel no abre" : CLAVE_PANEL === "demo123" ? "demo123 — cámbiala con PANEL_CLAVE" : "la de PANEL_CLAVE"})`);
  console.log(`   Simulador:  http://localhost:${PORT}/simulador.html`);
  console.log(`   Citas:      ${db.permanente ? "PostgreSQL (permanentes) ✔" : "archivo temporal (se borran al reiniciar en Render gratis)"}`);
  console.log(`   WhatsApp:   ${wa.configurado ? "configurado ✔" : "sin configurar (solo simulador)"}`);
  if (!process.env.ANTHROPIC_API_KEY) console.warn("⚠️  Falta ANTHROPIC_API_KEY en .env");
  recordatorios.iniciar();
  despierto.iniciar();
  calendario.iniciar(agenda, recordatorios);
  revisarTwilio();
  acomodarNumero();
});
conectarAudio(servidor);
