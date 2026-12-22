import "./env.js";
import express from "express";
import path from "node:path";
import * as db from "./db.js";
import * as agenda from "./agenda.js";
import * as wa from "./whatsapp.js";
import * as recordatorios from "./recordatorios.js";
import { responder, MODEL } from "./ia.js";
import { crearDemo } from "./demo.js";

const app = express();
const PORT = process.env.PORT || 3000;
const CLAVE_PANEL = process.env.PANEL_CLAVE || "demo123";

app.use(express.json({ limit: "1mb", verify: (req, _res, buf) => { req.rawBody = buf; } }));
app.use(express.static(path.resolve("public")));

app.get("/", (_req, res) => res.redirect("/panel.html"));
app.get("/salud", (_req, res) => res.json({ ok: true, clinica: agenda.clinica.nombre, whatsapp: wa.configurado, modelo: MODEL }));

// ---------- Demos públicas de automatsol365.com ----------
app.use("/api/demo", crearDemo());

// ---------- Procesamiento de mensajes (uno a la vez por paciente) ----------
const colas = new Map();
const vistos = new Set();

function enCola(telefono, tarea) {
  const previa = colas.get(telefono) || Promise.resolve();
  const sig = previa.then(tarea, tarea).finally(() => { if (colas.get(telefono) === sig) colas.delete(telefono); });
  colas.set(telefono, sig);
  return sig;
}

async function atender({ telefono, texto, nombre, messageId, enviar }) {
  db.agregarMensaje(telefono, "user", texto, nombre ? { nombre } : {});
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
    if (vistos.has(m.id)) continue; // Meta a veces reintenta el mismo mensaje
    vistos.add(m.id);
    if (vistos.size > 5000) vistos.delete(vistos.values().next().value);
    const texto = m.texto ?? "[El paciente envió un archivo, audio o imagen que no puedo ver]";
    enCola(m.de, () =>
      atender({ telefono: m.de, texto, nombre: m.nombre, messageId: m.id, enviar: (t) => wa.enviarTexto(m.de, t) }),
    ).catch((e) => {
      console.error("[webhook]", e);
      db.registrarEvento("error", `Mensaje de ${m.de}: ${e.message}`);
      wa.enviarTexto(m.de, `Perdón, tuve un problema técnico. Intenta de nuevo en un momento o llama al ${agenda.clinica.telefono_humano}.`).catch(() => {});
    });
  }
});

// ---------- Simulador web (para probar sin WhatsApp) ----------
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
    hoy,
    citas: citas.map((c) => ({ ...c, cuando: `${agenda.fechaBonita(c.fecha)} · ${agenda.horaBonita(c.hora)}` })),
    conversaciones: db.todasLasConversaciones()
      .map((c) => ({ telefono: c.telefono, nombre: c.nombre, pausado: !!c.pausadoPorHumano, mensajes: c.mensajes.slice(-60) }))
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
    if (!req.params.tel.startsWith("sim-")) await wa.enviarTexto(req.params.tel, texto);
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
  console.log(`   Simulador:  http://localhost:${PORT}/simulador.html`);
  console.log(`   WhatsApp:   ${wa.configurado ? "configurado ✔" : "sin configurar (solo simulador)"}`);
  if (!process.env.ANTHROPIC_API_KEY) console.warn("⚠️  Falta ANTHROPIC_API_KEY en .env");
  recordatorios.iniciar();
});
