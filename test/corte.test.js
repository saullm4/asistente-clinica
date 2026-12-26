import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { encender } from "./servidor.js";

const LLAVE = crypto.randomBytes(24), SID = "CA5f3c2b1a0e9d8c7b6a5f4e3d2c1b0a9e";
const aviso = (sid = SID) => ({ type: "call_initiation", data: { telephony_params: { direction: "inbound", call_sid: sid } } });
function firmar(cuerpo, { llave = LLAVE, hora = Math.floor(Date.now() / 1000) } = {}) {
  const f = crypto.createHmac("sha256", llave).update(`msg_1.${hora}.${JSON.stringify(cuerpo)}`).digest("base64");
  return { "webhook-id": "msg_1", "webhook-timestamp": String(hora), "webhook-signature": `v1,AAAA v1,${f}` };
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function montar(responder, extra) {
  const pedidos = [];
  const t = http.createServer((req, res) => {
    if (req.method === "GET") { res.writeHead(extra?.rechazar ? 401 : 200); return res.end('{"message":"Authentication Error"}'); } // revisión al encender
    let b = ""; req.on("data", (d) => { b += d; }).on("end", () => {
      pedidos.push({ ruta: req.url, auth: req.headers.authorization, cambio: b });
      res.writeHead(responder(pedidos.length)); res.end("{}");
    });
  });
  await new Promise((r) => t.listen(0, r));
  const s = await encender({
    CARTESIA_WEBHOOK_SECRETO: `whsec_${LLAVE.toString("base64")}`, TWILIO_ACCOUNT_SID: "ACx", TWILIO_API_KEY: "SKx", TWILIO_API_SECRET: "s",
    TWILIO_URL: `http://localhost:${t.address().port}`, CORTE_INTENTOS_MS: "0,20,20", LLAMADA_TOPE_SEGUNDOS: "1", ...extra,
  });
  return { s, pedidos, avisar: (c, h) => s.pedir("/api/corte", c, h), fin: async () => { await s.apagar(); t.closeAllConnections(); t.close(); } };
}

test("pone el límite en la llamada correcta y contesta lo que Cartesia espera", async () => {
  const m = await montar(() => 200, { LLAMADA_TOPE_SEGUNDOS: "" });
  const r = await m.avisar(aviso(), firmar(aviso()));
  assert.deepEqual([r.status, r.json], [200, { dynamic_variables: {} }]);
  await espera(150);
  assert.deepEqual(m.pedidos, [{ ruta: `/2010-04-01/Accounts/ACx/Calls/${SID}.json`, auth: `Basic ${Buffer.from("SKx:s").toString("base64")}`, cambio: "TimeLimit=600" }]);
  await m.fin();
});

test("sin firma buena no hace nada", async () => {
  const m = await montar(() => 200);
  for (const h of [{}, firmar(aviso(), { llave: Buffer.from("otra") }), firmar(aviso(), { hora: Math.floor(Date.now() / 1000) - 900 }), firmar(aviso("CA" + "0".repeat(32)))])
    assert.equal((await m.avisar(aviso(), h)).status, 401);
  await espera(100);
  assert.equal(m.pedidos.length, 0);
  await m.fin();
});

test("insiste si Twilio lo rechaza al principio", async () => {
  const m = await montar((n) => (n === 1 ? 400 : 200));
  await m.avisar(aviso(), firmar(aviso()));
  await espera(1300);
  assert.deepEqual(m.pedidos.map((p) => p.cambio), ["TimeLimit=1", "TimeLimit=1"]);
  await m.fin();
});

test("si Twilio nunca acepta el límite, el bot cuelga al cumplirse el tiempo", async () => {
  const m = await montar((n) => (n <= 3 ? 400 : 200));
  await m.avisar(aviso(), firmar(aviso()));
  await espera(600);
  assert.equal(m.pedidos.length, 3);
  await espera(800);
  assert.equal(m.pedidos.at(-1).cambio, "Status=completed");
  await m.fin();
});

test("identificadores raros o credenciales faltantes no tumban la llamada", async () => {
  const m = await montar(() => 200, { TWILIO_API_SECRET: "" });
  for (const c of [aviso(), aviso(null), aviso("../../x")]) assert.equal((await m.avisar(c, firmar(c))).status, 200);
  await espera(100);
  assert.equal(m.pedidos.length, 0);
  await m.fin();
});

test("al encender dice si Twilio acepta las claves, sin mostrar su valor", async () => {
  const sid = "a1".repeat(16);
  const buena = await montar(() => 200, { TWILIO_ACCOUNT_SID: `AC${sid}`, TWILIO_API_KEY: `SK${sid}` });
  const mala = await montar(() => 200, { TWILIO_ACCOUNT_SID: `SK${sid}`, TWILIO_API_KEY: "secreto-cruzado", rechazar: "si" });
  await espera(300);
  assert.match(buena.s.salida(), /Twilio aceptó las claves/);
  assert.doesNotMatch(buena.s.salida(), /cruzadas/);
  assert.match(mala.s.salida(), /TWILIO_ACCOUNT_SID tiene el SID de una API key \(SK\); TWILIO_API_KEY, otra cosa, de 15/);
  assert.match(mala.s.salida(), /no aceptó las claves: 401 Authentication Error/);
  assert.ok(![sid, "secreto-cruzado"].some((v) => (buena.s.salida() + mala.s.salida()).includes(v)));
  await Promise.all([buena.fin(), mala.fin()]);
});
