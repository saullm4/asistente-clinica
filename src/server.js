import "./env.js";
import express from "express";
import path from "node:path";
import * as db from "./db.js";
import * as agenda from "./agenda.js";
import * as wa from "./whatsapp.js";
import * as recordatorios from "./recordatorios.js";
import * as twilio from "./twilio.js";
import { canalDe, enviarTexto } from "./canales.js";
import { permitir } from "./limites.js";
import { montar as montarPaginas, urlPublica } from "./web.js";
import { responder } from "./ia.js";

const app = express();
const PORT = process.env.PORT || 3000;
const CLAVE_PANEL = process.env.PANEL_CLAVE || "demo123";

app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(express.static(path.resolve("public")));

app.get("/", (_req, res) => res.redirect("/panel.html"));
app.get("/salud", (_req, res) => res.json({ ok: true, clinica: agenda.clinica.nombre, whatsapp: wa.configurado, twilio: twilio.configurado }));

// ---------- Procesamiento de mensajes (uno a la vez por paciente) ----------
const colas = new Map();
const vistos = new Set();

function enCola(telefono, tarea) {
  const previa = colas.get(telefono) || Promise.resolve();
  const sig = previa.then(tarea, tarea).finally(() => { if (colas.get(telefono) === sig) colas.delete(telefono); });
  colas.set(telefono, sig);
  return sig;
}

function esNuevo(id) {
  if (vistos.has(id)) return false;
  vistos.add(id);
  if (vistos.size > 5000) vistos.delete(vistos.values().next().value);
  return true;
}

async function atender({ telefono, texto, nombre, canal, messageId, enviar }) {
  db.agregarMensaje(telefono, "user", texto, { ...(nombre && { nombre }), ...(canal && { canal }) });
  if (db.conversacion(telefono)?.pausadoPorHumano) {
    db.registrarEvento("mensaje_para_humano", `${nombre || telefono}: ${texto.slice(0, 80)}`);
    return null; // el personal está atendiendo esta conversación
  }
  if (messageId) wa.marcarLeidoYEscribiendo(messageId);
  const t0 = Date.now();
  const r = await responder(telefono, texto, { nombrePerfil: nombre });
  db.agregarMensaje(telefono, "assistant", r.texto);
  console.log(`[ia] ${telefono} · ${Date.now() - t0} ms · tokens entrada ${r.uso.entrada} (caché ${r.uso.cache}) salida ${r.uso.salida}`);
  if (enviar) await enviar(r.texto);
  return r;
}

// Mensaje de WhatsApp, venga de Meta o de Twilio. La respuesta sale por el mismo canal.
function procesarWhatsApp({ canal, de, nombre, texto, messageId }) {
  const enviar = (t) => (canal === "twilio" ? twilio : wa).enviarTexto(de, t);
  enCola(de, () =>
    atender({ telefono: de, texto: texto ?? "[El paciente envió un archivo, audio o imagen que no puedo ver]", nombre, canal, messageId, enviar }),
  ).catch((e) => {
    console.error(`[${canal}]`, e);
    db.registrarEvento("error", `Mensaje de ${de}: ${e.message}`);
    enviar(`Perdón, tuve un problema técnico. Intenta de nuevo en un momento o llama al ${agenda.clinica.telefono_humano}.`).catch(() => {});
  });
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
      db.registrarEvento("error", `WhatsApp no entregó a ${e.para}: ${detalle}`);
    } else console.log(`[entrega] ${e.para} ${e.estado}`);
  }
  for (const m of wa.mensajesEntrantes(req.body)) {
    if (!esNuevo(m.id)) continue; // Meta a veces reintenta el mismo mensaje
    procesarWhatsApp({ canal: "meta", de: m.de, nombre: m.nombre, texto: m.texto, messageId: m.id });
  }
});

// ---------- Webhook de WhatsApp por Twilio (respaldo opcional) ----------
app.post("/webhook/twilio", express.urlencoded({ extended: false }), (req, res) => {
  if (!twilio.configurado) return res.sendStatus(404);
  const cuerpo = req.body || {};
  if (!twilio.firmaValida(urlPublica(req) + req.originalUrl, cuerpo, req.get("x-twilio-signature"))) {
    console.warn("[twilio] firma inválida: revisa TWILIO_AUTH_TOKEN y que la URL en Twilio sea exactamente", `${urlPublica(req)}/webhook/twilio`);
    return res.sendStatus(403);
  }
  // Respuesta vacía: la contestación se manda después, porque la IA puede tardar más de lo que Twilio espera.
  res.type("text/xml").send("<Response></Response>");
  const m = twilio.mensajeEntrante(cuerpo);
  if (m && esNuevo(m.id)) procesarWhatsApp({ canal: "twilio", ...m });
});

// ---------- Chat web para pacientes ----------
montarPaginas(app);
const ipDe = (req) => (req.get("x-forwarded-for") || req.ip || "").split(",")[0].trim();
const chat = express.Router();
chat.use((req, res, next) => {
  const sesion = req.get("x-sesion") || "";
  if (!/^[0-9a-f]{32}$/.test(sesion)) return res.status(400).json({ error: "Vuelve a abrir el chat." });
  req.telefono = `web-${sesion}`;
  next();
});
const estadoChat = (telefono) => ({
  mensajes: db.historial(telefono),
  pausado: Boolean(db.conversacion(telefono)?.pausadoPorHumano),
});
chat.get("/", (req, res) => res.json(estadoChat(req.telefono)));
chat.post("/", async (req, res) => {
  const texto = typeof req.body?.texto === "string" ? req.body.texto.trim().slice(0, 2000) : "";
  const llama = `llama al ${agenda.clinica.telefono_humano}`;
  if (!texto) return res.status(400).json({ error: "Escribe un mensaje." });
  if (!permitir(req.telefono, `ip-${ipDe(req)}`))
    return res.status(429).json({ error: `Recibimos demasiados mensajes. Intenta más tarde o ${llama}.` });
  try {
    await enCola(req.telefono, () => atender({ telefono: req.telefono, texto }));
    res.json(estadoChat(req.telefono));
  } catch (e) {
    console.error("[chat]", e);
    db.registrarEvento("error", `Chat web: ${e.message}`);
    res.status(500).json({ error: `Tuvimos un problema técnico. Intenta de nuevo en un momento o ${llama}.` });
  }
});
app.use("/api/chat", chat);

// ---------- Simulador web (para probar sin WhatsApp) ----------
app.post("/api/simular", async (req, res) => {
  const { sesion, texto, nombre } = req.body || {};
  if (!sesion || !texto) return res.status(400).json({ error: "Falta sesion o texto" });
  const telefono = `sim-${String(sesion).replace(/[^a-z0-9]/gi, "").slice(0, 20)}`;
  if (!permitir(telefono, `ip-${ipDe(req)}`)) return res.status(429).json({ error: "Demasiados mensajes en esta hora." });
  try {
    const r = await enCola(telefono, () => atender({ telefono, texto: String(texto).slice(0, 2000), nombre }));
    res.json({ texto: r?.texto ?? null, acciones: r?.acciones ?? [], pausado: !r });
  } catch (e) {
    console.error("[simular]", e);
    res.status(500).json({ error: e.message });
  }
});
app.get("/api/simular/:sesion", (req, res) => {
  const telefono = `sim-${String(req.params.sesion).replace(/[^a-z0-9]/gi, "").slice(0, 20)}`;
  res.json({ mensajes: db.historial(telefono) });
});

// ---------- API del panel (protegida con clave) ----------
const panel = express.Router();
panel.use((req, res, next) => (req.get("x-clave") === CLAVE_PANEL ? next() : res.status(401).json({ error: "Clave incorrecta" })));

panel.get("/estado", (_req, res) => {
  const hoy = agenda.ahoraLocal().fecha;
  const citas = db.todasLasCitas().slice().sort((a, b) => a.inicioUTC.localeCompare(b.inicioUTC));
  res.json({
    clinica: { nombre: agenda.clinica.nombre, asistente: agenda.clinica.asistente },
    whatsapp: wa.configurado,
    twilio: twilio.configurado,
    hoy,
    citas: citas.map((c) => ({ ...c, canal: canalDe(c.telefono), cuando: `${agenda.fechaBonita(c.fecha)} · ${agenda.horaBonita(c.hora)}` })),
    conversaciones: db.todasLasConversaciones()
      .map((c) => ({ telefono: c.telefono, canal: canalDe(c.telefono), nombre: c.nombre, pausado: !!c.pausadoPorHumano, mensajes: c.mensajes.slice(-60) }))
      .sort((a, b) => (b.mensajes.at(-1)?.ts || "").localeCompare(a.mensajes.at(-1)?.ts || "")),
    eventos: db.eventos().slice(0, 50),
  });
});

panel.post("/recordatorio/:id", async (req, res) => {
  const cita = db.buscarCita(req.params.id);
  if (!cita) return res.status(404).json({ error: "No existe" });
  res.json(await recordatorios.enviarRecordatorio(cita, 1440, { forzar: true }));
});

panel.post("/cita/:id/cancelar", (req, res) => {
  const cita = db.buscarCita(req.params.id);
  if (!cita) return res.status(404).json({ error: "No existe" });
  res.json(agenda.cancelar({ telefono: cita.telefono, id: cita.id }));
});

panel.post("/conversacion/:tel/pausa", (req, res) => {
  db.setPausaHumano(req.params.tel, Boolean(req.body?.pausado));
  res.json({ ok: true });
});

panel.post("/conversacion/:tel/responder", async (req, res) => {
  const texto = String(req.body?.texto || "").trim();
  if (!texto) return res.status(400).json({ error: "Texto vacío" });
  try {
    await enviarTexto(req.params.tel, texto);
    db.agregarMensaje(req.params.tel, "assistant", texto);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

panel.post("/borrar-todo", (_req, res) => { db.borrarTodo(); res.json({ ok: true }); });

app.use("/api/panel", panel);

app.listen(PORT, () => {
  console.log(`\n✅ Asistente de ${agenda.clinica.nombre} escuchando en http://localhost:${PORT}`);
  console.log(`   Panel:      http://localhost:${PORT}/panel.html  (clave: ${CLAVE_PANEL === "demo123" ? "demo123 — cámbiala con PANEL_CLAVE" : "la de PANEL_CLAVE"})`);
  console.log(`   Chat web:   http://localhost:${PORT}/chat  (QR para imprimir: /qr)`);
  console.log(`   Simulador:  http://localhost:${PORT}/simulador.html`);
  console.log(`   WhatsApp:   ${wa.configurado ? "configurado ✔" : "sin configurar (solo simulador)"}`);
  if (twilio.configurado) console.log("   Twilio:     configurado ✔ (webhook en /webhook/twilio)");
  if (!process.env.ANTHROPIC_API_KEY) console.warn("⚠️  Falta ANTHROPIC_API_KEY en .env");
  recordatorios.iniciar();
});
