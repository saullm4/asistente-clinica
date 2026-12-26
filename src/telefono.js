// Puente entre Twilio y Cartesia para que la asistente no se escuche a sí misma, ni en altavoz.
// Cartesia no quita el eco ni deja apagar las interrupciones, así que el audio pasa por aquí:
// mientras la asistente habla (y un momento después) Cartesia recibe silencio en lugar de la línea.
// A cambio, no se le puede interrumpir: lo que se diga encima de ella no se oye.
// Si algo falla antes de contestar, la llamada se manda a la conexión directa de Cartesia, que queda guardada
// en Twilio como respaldo del número (o en TELEFONO_RESPALDO_URL).
import crypto from "node:crypto";
import express from "express";
import { WebSocket, WebSocketServer } from "ws";
import * as agenda from "./agenda.js";
import * as db from "./db.js";
import { cuentaTwilio, limitar } from "./corte.js";
import { anotarOrigen } from "./registro.js";
import { normalizarTelefono } from "./telefonos.js";

const CLAVE = (process.env.CARTESIA_API_KEY || "").trim();
const CARTESIA = process.env.CARTESIA_URL || "https://api.cartesia.ai";
const VERSION = "2026-08-14";
const AGENTE = process.env.LLAMADAS_AGENTE || agenda.clinica.agente_cartesia || "";
let respaldo = (process.env.TELEFONO_RESPALDO_URL || "").trim();
const COLA_MS = Number(process.env.ECO_COLA_MS || 350); // lo que tarda en apagarse el eco después de la última palabra
const NUMERO = (process.env.TELEFONO_NUMERO || "").trim(); // con lada: +52...
const PUENTE = (process.env.TELEFONO_PUENTE || "").trim().toLowerCase(); // "si" pasa el número por aquí, "no" lo regresa
const RUTA_AUDIO = "/api/telefono/audio";
const TONO = 8; // bytes por milisegundo en mu-law de 8000 Hz

const boletos = new Map(); // un boleto por llamada: sin él nadie puede abrir una sesión, que cuesta

const xml = (t) => String(t).replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const twiml = (res, cuerpo) => res.type("text/xml").send(`<?xml version="1.0" encoding="UTF-8"?><Response>${cuerpo}</Response>`);
const alRespaldo = (res) => twiml(res, respaldo
  ? `<Redirect method="POST">${xml(respaldo)}</Redirect>`
  : `<Say language="es-MX">Por el momento no podemos contestar. Por favor llame más tarde.</Say><Hangup/>`);

async function pedirACartesia(ruta, opciones = {}) {
  const r = await fetch(`${CARTESIA}${ruta}`, {
    ...opciones,
    headers: { "X-API-Key": CLAVE, "Cartesia-Version": VERSION, "content-type": "application/json" },
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error(`Cartesia respondió ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

const textoAhora = () => {
  const { fecha, hora } = agenda.ahoraLocal();
  return `${agenda.fechaBonita(fecha)}, ${hora} (${fecha}, hora de la clínica)`;
};

// Fuera de su propia conexión telefónica, Cartesia no conoce el número del que llaman: se escribe, con la hora, en las instrucciones vigentes.
async function abrirSesion(desde) {
  const { config } = await pedirACartesia(`/v1/agents/${AGENTE}`);
  if (!config?.instructions) throw new Error("Cartesia no regresó las instrucciones");
  const instructions = config.instructions.replaceAll("{{system__caller_id}}", desde ? `+${desde}` : "").replaceAll("{{system__time}}", textoAhora());
  const s = await pedirACartesia(`/v1/agents/websocket/${AGENTE}/sessions`, { method: "POST", body: JSON.stringify({ config_overrides: { instructions } }) });
  const url = new URL(s.url);
  url.searchParams.set("cartesia_version", VERSION);
  url.searchParams.set("access_token", s.token);
  return url.href;
}

export function crearTelefono() {
  const rutas = express.Router();
  rutas.use(express.urlencoded({ extended: false }));

  rutas.post("/", async (req, res) => {
    const sid = String(req.body?.CallSid || "");
    if (!CLAVE || !AGENTE || !process.env.RENDER_EXTERNAL_URL || !/^CA[0-9a-f]{32}$/i.test(sid)) return alRespaldo(res);
    try {
      // La petición no prueba quién la manda: el número y el estado se le preguntan a Twilio.
      const ll = await cuentaTwilio(`Calls/${sid}.json`);
      if (ll.direction !== "inbound" || !["queued", "ringing", "in-progress"].includes(ll.status)) return twiml(res, "<Hangup/>");
      const desde = normalizarTelefono(ll.from);
      if (desde && (await db.estaBloqueado(desde).catch(() => false))) {
        console.log("[bloqueo] llamada rechazada");
        return twiml(res, "<Reject/>");
      }
      const url = await abrirSesion(desde), boleto = crypto.randomUUID();
      boletos.set(boleto, { sid, desde, url, usado: false, contestada: false });
      setTimeout(() => boletos.delete(boleto), 15 * 60000).unref();
      limitar(sid).catch((e) => console.error(`[corte] ${sid} sin límite: ${e.message}`));
      const base = new URL(process.env.RENDER_EXTERNAL_URL);
      const audio = new URL(RUTA_AUDIO, base);
      audio.protocol = base.protocol === "http:" ? "ws:" : "wss:";
      twiml(res, `<Connect><Stream url="${xml(audio.href)}"><Parameter name="boleto" value="${boleto}"/></Stream></Connect>`
        + `<Redirect method="POST">${xml(new URL(`/api/telefono/fin?boleto=${boleto}`, base).href)}</Redirect>`);
    } catch (e) {
      console.error(`[telefono] ${sid} va al respaldo: ${e.message}`);
      alRespaldo(res);
    }
  });

  // Temporal, para medir el eco: entrega solo las grabaciones de REVISION_LLAMADAS y solo con la clave. Sin las dos variables no existe.
  rutas.get("/grabacion/:id", async (req, res) => {
    const clave = process.env.REVISION_CLAVE || "", permitidas = (process.env.REVISION_LLAMADAS || "").split(",").filter(Boolean);
    const huella = (t) => crypto.createHash("sha256").update(t).digest();
    if (clave.length < 32 || !permitidas.length || !crypto.timingSafeEqual(huella(clave), huella(String(req.headers["x-clave"] || "")))) return res.sendStatus(404);
    if (!permitidas.includes(req.params.id)) return res.sendStatus(404);
    try {
      const r = await fetch(`${CARTESIA}/agents/calls/${req.params.id}/audio`, { headers: { authorization: `Bearer ${CLAVE}`, "Cartesia-Version": VERSION }, signal: AbortSignal.timeout(60000) });
      if (!r.ok) return res.status(502).json({ error: `Cartesia respondió ${r.status}` });
      res.set("Cache-Control", "no-store").type("audio/wav").send(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  // Twilio llega aquí cuando se cierra el audio. Si la asistente nunca contestó, todavía se puede atender por el respaldo.
  rutas.post("/fin", (req, res) => (boletos.get(String(req.query.boleto))?.contestada ? twiml(res, "<Hangup/>") : alRespaldo(res)));
  return rutas;
}

export function conectarAudio(servidor) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  servidor.on("upgrade", (req, socket, cabeza) => {
    if (req.url.split("?")[0] !== RUTA_AUDIO) return socket.destroy();
    wss.handleUpgrade(req, socket, cabeza, atender);
  });
}

const ABRIR = JSON.stringify({ type: "session_create", audio: { input_format: "mulaw_8000", output_delivery: "speaking_pace", continuous_input: true } });

// Al encender: comprueba que la asistente contesta por el puente (cuelga al oír el saludo) y acomoda el número en Twilio.
function probarSaludo(url) {
  return new Promise((bien, mal) => {
    const ws = new WebSocket(url);
    const fin = (error) => { clearTimeout(reloj); ws.removeAllListeners("close"); ws.close(1000); if (error) mal(new Error(error)); else bien(); };
    const reloj = setTimeout(() => fin("no se oyó el saludo en 15 segundos"), 15000);
    ws.on("open", () => ws.send(ABRIR));
    ws.on("message", (crudo) => {
      const e = JSON.parse(crudo);
      if (e.type === "audio_output") fin();
      if (e.type === "error") fin(`${e.code || ""} ${e.message || ""}`);
    });
    ws.on("error", (e) => fin(e.message));
    ws.on("close", (codigo) => fin(`se cerró sin saludar (${codigo})`));
  });
}

export async function acomodarNumero() {
  if (!NUMERO) return;
  try {
    const { incoming_phone_numbers: [n] = [] } = await cuentaTwilio(`IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(NUMERO)}`);
    if (!n) throw new Error("ese número no está en la cuenta de Twilio");
    const aqui = new URL("/api/telefono", process.env.RENDER_EXTERNAL_URL).href, puesto = n.voice_url === aqui;
    if (puesto) respaldo ||= n.voice_fallback_url || "";
    const cambiar = (c) => cuentaTwilio(`IncomingPhoneNumbers/${n.sid}.json`, c);
    if (puesto && PUENTE === "no") {
      if (!respaldo) throw new Error("no hay respaldo al cual regresar");
      await cambiar({ VoiceUrl: respaldo, VoiceMethod: "POST", VoiceFallbackUrl: "" });
      return console.log("[telefono] el número regresó a la conexión directa de Cartesia");
    }
    await probarSaludo(await abrirSesion(""));
    console.log("[telefono] prueba correcta: la asistente saludó por el puente");
    if (puesto) return console.log("[telefono] el número ya pasa por el puente");
    if (PUENTE !== "si") return console.log("[telefono] el número sigue directo con Cartesia");
    // Con una app o troncal, Twilio no usa voice_url: cambiarla no serviría.
    if (!n.voice_url || n.voice_application_sid || n.trunk_sid) throw new Error("el número no usa una Voice URL; no se cambió");
    await cambiar({ VoiceUrl: aqui, VoiceMethod: "POST", VoiceFallbackUrl: n.voice_url, VoiceFallbackMethod: n.voice_method || "POST" });
    respaldo ||= n.voice_url;
    console.log("[telefono] el número ya pasa por el puente; el respaldo es la conexión directa");
  } catch (e) {
    console.error(`[telefono] no se acomodó el número: ${e.message}`);
  }
}

function atender(twilio) {
  let cartesia = null, stream = "", lista = false, boleto = null;
  let pendientes = 0, sonandoHasta = 0, callarHasta = 0;
  const sinBoleto = setTimeout(() => twilio.close(), 10000);

  const aTwilio = (m) => { if (twilio.readyState === WebSocket.OPEN) twilio.send(JSON.stringify({ ...m, streamSid: stream })); };
  // Twilio avisa (mark) cuando de verdad terminó de sonar cada trozo. Si un aviso se pierde, cuenta el reloj.
  function hablando() {
    const ahora = Date.now();
    if (pendientes > 0 && ahora < sonandoHasta + 3000) return true;
    return ahora < Math.max(callarHasta, pendientes > 0 ? 0 : sonandoHasta);
  }

  function conectar() {
    cartesia = new WebSocket(boleto.url);
    cartesia.on("open", () => cartesia.send(ABRIR));
    cartesia.on("message", (crudo) => {
      let e;
      try { e = JSON.parse(crudo); } catch { return; }
      if (e.type === "session_ready") {
        lista = true;
        boleto.contestada = true;
        anotarOrigen(e.call_id, boleto.desde);
        console.log(`[telefono] ${boleto.sid} contestada`);
      } else if (e.type === "audio_output" && e.audio) {
        sonandoHasta = Math.max(Date.now(), sonandoHasta) + Buffer.byteLength(e.audio, "base64") / TONO;
        pendientes++;
        aTwilio({ event: "media", media: { payload: e.audio } });
        aTwilio({ event: "mark", mark: { name: "voz" } });
      } else if (e.type === "audio_output_clear") {
        sonandoHasta = Date.now();
        aTwilio({ event: "clear" });
      } else if (e.type === "error") console.error(`[telefono] ${boleto.sid}: ${e.code || ""} ${e.message || ""}`);
    });
    cartesia.on("error", (e) => console.error(`[telefono] ${boleto.sid}: ${e.message}`));
    // La asistente colgó: se deja sonar la despedida que ya iba en camino.
    cartesia.on("close", () => {
      const limite = Date.now() + 10000;
      const cerrar = () => (hablando() && Date.now() < limite && twilio.readyState === WebSocket.OPEN ? setTimeout(cerrar, 100) : twilio.close());
      cerrar();
    });
  }

  twilio.on("message", (crudo) => {
    let m;
    try { m = JSON.parse(crudo); } catch { return; }
    if (m.event === "start" && !boleto) {
      const b = boletos.get(m.start?.customParameters?.boleto);
      if (!b || b.usado || b.sid !== m.start.callSid) return twilio.close();
      clearTimeout(sinBoleto);
      b.usado = true;
      boleto = b;
      stream = m.start.streamSid;
      conectar();
    } else if (m.event === "media" && lista && cartesia.readyState === WebSocket.OPEN) {
      const linea = m.media.payload;
      const audio = hablando() ? Buffer.alloc(Buffer.byteLength(linea, "base64"), 0xff).toString("base64") : linea;
      cartesia.send(JSON.stringify({ type: "audio_input", audio }));
    } else if (m.event === "mark") {
      pendientes = Math.max(0, pendientes - 1);
      if (!pendientes) { sonandoHasta = Date.now(); callarHasta = Date.now() + COLA_MS; }
    } else if (m.event === "stop") cartesia?.close(1000);
  });
  twilio.on("error", (e) => console.error("[telefono]", e.message));
  twilio.on("close", () => {
    clearTimeout(sinBoleto);
    if (cartesia && cartesia.readyState <= WebSocket.OPEN) cartesia.close(1000);
  });
}
