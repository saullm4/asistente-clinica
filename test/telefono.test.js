// Llamada completa con Twilio y Cartesia de mentira. El Twilio de mentira regresa el eco, como un teléfono en altavoz.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { encender } from "./servidor.js";

const SID = "CA5f3c2b1a0e9d8c7b6a5f4e3d2c1b0a9e", RESPALDO = "https://respaldo.ejemplo/llamada?a=1&b=2";
const LLAVE = crypto.randomBytes(24);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const trozo = (byte) => Buffer.alloc(160, byte).toString("base64"); // 20 ms
const VOZ = 0x11, ECO = 0xc6, PACIENTE = 0x12, SILENCIO = 0xff; // el eco llega unos 20 dB más bajo

async function montar({ cartesiaFalla = false, llamada = {}, numero, env } = {}) {
  const recibido = [], sesiones = [];
  let sofia;
  const cartesia = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => { b += d; }).on("end", () => {
      if (cartesiaFalla) { res.writeHead(500); return res.end("{}"); }
      if (req.method === "GET") return res.end(JSON.stringify({ config: { instructions: "Llama: {{system__caller_id}}. Hora: {{system__time}}" } }));
      sesiones.push(JSON.parse(b));
      res.end(JSON.stringify({ url: `ws://localhost:${cartesia.address().port}/ws`, token: "t", call_id: "ac_1" }));
    });
  });
  new WebSocketServer({ server: cartesia }).on("connection", (ws) => {
    sofia = ws;
    ws.on("message", (m) => {
      const e = JSON.parse(m);
      if (e.type === "session_create") {
        ws.send(JSON.stringify({ type: "session_ready", call_id: "ac_1" }));
        if (numero) ws.send(JSON.stringify({ type: "audio_output", audio: trozo(VOZ) }));
      }
      if (e.type === "audio_input") { const b = Buffer.from(e.audio, "base64"); for (let i = 0; i < b.length; i += 160) recibido.push(b[i]); }
    });
  });
  const cambios = [];
  const twilio = http.createServer((req, res) => {
    if (req.method === "POST") { req.on("data", (d) => cambios.push(String(d))); return req.on("end", () => res.end("{}")); }
    if (req.url.includes("IncomingPhoneNumbers")) return res.end(JSON.stringify({ incoming_phone_numbers: numero ? [{ sid: "PN1", voice_method: "POST", ...numero }] : [] }));
    res.end(JSON.stringify({ direction: "inbound", status: "ringing", from: "+525512345678", ...llamada }));
  });
  await Promise.all([cartesia, twilio].map((x) => new Promise((r) => x.listen(0, r))));
  const s = await encender({
    CARTESIA_API_KEY: "clave", CARTESIA_URL: `http://localhost:${cartesia.address().port}`, LLAMADAS_AGENTE: "agent_x", TELEFONO_RESPALDO_URL: RESPALDO,
    TWILIO_ACCOUNT_SID: "ACx", TWILIO_API_KEY: "SKx", TWILIO_API_SECRET: "s", TWILIO_URL: `http://localhost:${twilio.address().port}`, CORTE_INTENTOS_MS: "0",
    RENDER_EXTERNAL_URL: "http://bot.ejemplo", ...env, MANTENER_DESPIERTO: "no", CARTESIA_WEBHOOK_SECRETO: `whsec_${LLAVE.toString("base64")}`,
  });
  const tel = async (ruta, sid = SID) => (await fetch(`${s.url}${ruta}`, { method: "POST", body: new URLSearchParams({ CallSid: sid }) })).text();
  return {
    s, tel, recibido, sesiones, cambios, sofia: () => sofia,
    fin: async () => { await s.apagar(); for (const x of [cartesia, twilio]) { x.closeAllConnections(); x.close(); } },
  };
}

// Reproduce lo que recibe en tiempo real, avisa con mark y mete en la línea el eco 150 ms después.
function telefono(url, boleto, sid = SID) {
  const ws = new WebSocket(`${url.replace("http", "ws")}/api/telefono/audio`), cola = [], eco = [];
  let paciente = false, cerrado = false;
  const reloj = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const suena = cola[0]?.event === "media" ? cola.shift() : null;
    while (cola[0]?.event === "mark") ws.send(JSON.stringify({ event: "mark", mark: cola.shift().mark }));
    if (suena) eco.push(Date.now() + 150);
    const hayEco = eco.length && eco[0] <= Date.now() && eco.shift();
    ws.send(JSON.stringify({ event: "media", media: { payload: trozo(paciente ? PACIENTE : hayEco ? ECO : SILENCIO) } }));
  }, 20);
  ws.on("open", () => ws.send(JSON.stringify({ event: "start", start: { streamSid: "MZ1", callSid: sid, customParameters: { boleto } } })));
  ws.on("message", (m) => { const e = JSON.parse(m); if (e.event === "clear") cola.length = 0; else cola.push(e); });
  ws.on("close", () => { cerrado = true; clearInterval(reloj); });
  return { ws, cola, hablar: (si) => { paciente = si; }, cerrado: () => cerrado };
}
const decir = (ws, n) => { for (let i = 0; i < n; i++) ws.send(JSON.stringify({ type: "audio_output", audio: trozo(VOZ) })); };

test("en altavoz la asistente no se escucha a sí misma y sí oye al paciente", async () => {
  const m = await montar();
  const r = await m.tel("/api/telefono");
  assert.match(r, /<Stream url="ws:\/\/bot\.ejemplo\/api\/telefono\/audio">/);
  assert.equal(m.sesiones.length, 1);
  assert.match(m.sesiones[0].config_overrides.instructions, /^Llama: \+525512345678\. Hora: .*\d\d:\d\d \(20\d\d-\d\d-\d\d, hora de la clínica\)$/);
  const boleto = r.match(/value="([^"]+)"/)[1], t = telefono(m.s.url, boleto);
  await espera(300);
  decir(m.sofia(), 200); // el saludo, de 4 segundos
  await espera(4700);
  assert.ok(m.recibido.length > 150, "la línea sigue mandando audio");
  assert.ok(m.recibido.every((b) => b === SILENCIO), "no se oye su propio eco");
  t.hablar(true); // la interrumpe
  decir(m.sofia(), 50);
  await espera(400);
  assert.ok(m.recibido.includes(PACIENTE), "sí oye a quien la interrumpe");
  t.hablar(false);
  await espera(1500);
  // Se despide y cuelga: primero termina de sonar.
  decir(m.sofia(), 20);
  await espera(50);
  m.sofia().close();
  await espera(150);
  assert.equal(t.cerrado(), false);
  await espera(1200);
  assert.equal(t.cerrado(), true);
  assert.match(await m.tel(`/api/telefono/fin?boleto=${boleto}`), /<Hangup\/>/);
  assert.deepEqual(m.cambios, ["TimeLimit=360"]);
  // Cartesia avisa que terminó, sin número: se guarda con el que dio Twilio.
  const aviso = { type: "call_ended", data: { id: "ac_1", agent_id: "agent_x", status: "completed", start_time: new Date(Date.now() - 60000).toISOString(), end_time: new Date().toISOString(), transcript: [] } };
  const hora = Math.floor(Date.now() / 1000), firma = crypto.createHmac("sha256", LLAVE).update(`m.${hora}.${JSON.stringify(aviso)}`).digest("base64");
  assert.equal((await m.s.pedir("/api/corte", aviso, { "webhook-id": "m", "webhook-timestamp": String(hora), "webhook-signature": `v1,${firma}` })).status, 200);
  const mes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
  const { ultimas } = (await m.s.pedir(`/api/panel/reporte/${mes}`, null, { "x-clave": "panel" })).json;
  assert.deepEqual([ultimas.length, ultimas[0]?.desde], [1, "525512345678"]);
  await m.fin();
});

test("una nota en inglés no le suena al paciente, y lo demás sí", async () => {
  const m = await montar(), boleto = (await m.tel("/api/telefono")).match(/value="([^"]+)"/)[1], t = telefono(m.s.url, boleto);
  await espera(200);
  let sonaron = 0;
  t.ws.on("message", (x) => { const e = JSON.parse(x); if (e.event === "media") sonaron += Buffer.from(e.media.payload, "base64").length / 160; });
  const di = (texto, n) => { for (const e of [{ type: "turn_started", turn: 1, role: "assistant" }, { type: "turn_output_text_delta", turn: 1, role: "assistant", text: texto }]) m.sofia().send(JSON.stringify(e)); decir(m.sofia(), n); };
  di("Tengo lugar a las cinco y media. ", 90);
  await espera(100);
  assert.equal(sonaron, 90);
  di("Wait, the other slot is not available. Let me fix that.", 150);
  await espera(100);
  assert.ok(sonaron < 95, `sonaron ${sonaron}`);
  m.sofia().send(JSON.stringify({ type: "audio_output_clear" }));
  di("¿Cuál le acomoda?", 40);
  await espera(100);
  assert.ok(sonaron >= 130 && sonaron < 135);
  t.ws.close();
  await m.fin();
});

test("si Cartesia o la configuración fallan, contesta por la conexión de respaldo", async () => {
  const m = await montar({ cartesiaFalla: true });
  assert.match(await m.tel("/api/telefono"), /<Redirect method="POST">https:\/\/respaldo\.ejemplo\/llamada\?a=1&#38;b=2</);
  assert.match(await m.tel("/api/telefono/fin?boleto=nada"), /respaldo\.ejemplo/);
  await m.fin();
});

test("sin un boleto válido no se abre el audio, y cada boleto sirve una vez", async () => {
  const m = await montar();
  const falso = telefono(m.s.url, "inventado");
  await espera(200);
  assert.equal(falso.cerrado(), true);
  const boleto = (await m.tel("/api/telefono")).match(/value="([^"]+)"/)[1];
  const otra = telefono(m.s.url, boleto, "CA" + "0".repeat(32));
  await espera(200);
  assert.equal(otra.cerrado(), true);
  const buena = telefono(m.s.url, boleto);
  await espera(200);
  const repetida = telefono(m.s.url, boleto);
  await espera(200);
  assert.deepEqual([buena.cerrado(), repetida.cerrado()], [false, true]);
  buena.ws.close();
  await m.fin();
});

test("un número bloqueado o una llamada que ya terminó no llegan a la asistente", async () => {
  const m = await montar();
  await fetch(`${m.s.url}/api/panel/bloqueo/5512345678`, { method: "POST", headers: { "x-clave": "panel", "content-type": "application/json" }, body: '{"bloqueado":true}' });
  assert.match(await m.tel("/api/telefono"), /<Reject\/>/);
  const v = await montar({ llamada: { status: "completed" } });
  assert.match(await v.tel("/api/telefono"), /<Hangup\/>/);
  assert.equal(m.sesiones.length + v.sesiones.length, 0);
  await Promise.all([m.fin(), v.fin()]);
});

const CARTESIA_URL = "https://cartesia.ejemplo/voz", AQUI = "http://bot.ejemplo/api/telefono";
const cambio = (m) => m.cambios.map((c) => Object.fromEntries(new URLSearchParams(c)));
const conNumero = async (numero, puente, extra) => {
  const m = await montar({ numero, env: { TELEFONO_NUMERO: "+525500000000", TELEFONO_PUENTE: puente, TELEFONO_RESPALDO_URL: "" }, ...extra });
  await espera(400);
  return m;
};

test("al encender pasa el número por el puente solo si se pide y la prueba salió bien", async () => {
  const pide = await conNumero({ voice_url: CARTESIA_URL }, "si");
  assert.deepEqual(cambio(pide), [{ VoiceUrl: AQUI, VoiceMethod: "POST", VoiceFallbackUrl: CARTESIA_URL, VoiceFallbackMethod: "POST" }]);
  assert.match(await pide.tel("/api/telefono/fin?boleto=nada"), /cartesia\.ejemplo/);
  const otros = await Promise.all([
    conNumero({ voice_url: CARTESIA_URL }, ""),
    conNumero({ voice_url: CARTESIA_URL }, "si", { cartesiaFalla: true }),
    conNumero({ voice_url: CARTESIA_URL, trunk_sid: "TK1" }, "si"),
    conNumero({ voice_url: AQUI, voice_fallback_url: CARTESIA_URL }, "si"),
  ]);
  for (const m of otros) assert.deepEqual(m.cambios, []);
  assert.match(await otros[3].tel("/api/telefono/fin?boleto=nada"), /cartesia\.ejemplo/, "después de reiniciar recuerda el respaldo");
  await Promise.all([pide, ...otros].map((m) => m.fin()));
});

test("TELEFONO_PUENTE=no regresa el número a la conexión directa", async () => {
  const m = await conNumero({ voice_url: AQUI, voice_fallback_url: CARTESIA_URL }, "no", { cartesiaFalla: true });
  assert.deepEqual(cambio(m), [{ VoiceUrl: CARTESIA_URL, VoiceMethod: "POST", VoiceFallbackUrl: "" }]);
  await m.fin();
});
