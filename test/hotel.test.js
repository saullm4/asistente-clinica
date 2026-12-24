import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { encender } from "./servidor.js";

async function cartesiaFalsa(status = 200) {
  const pedidos = [];
  const s = http.createServer((req, res) => {
    pedidos.push({ ruta: req.url, clave: req.headers["x-api-key"], version: req.headers["cartesia-version"] });
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify({ url: "wss://api.cartesia.ai/v1/agents/websocket/agente", token: "ficha", call_id: "ac_1" }));
  });
  await new Promise((r) => s.listen(0, r));
  return { pedidos, url: `http://localhost:${s.address().port}`, cerrar: () => { s.closeAllConnections(); s.close(); } };
}
const llamar = (s) => s.pedir("/api/hotel/llamada", {});

test("sin CARTESIA_API_KEY avisa y no llama a nadie", async () => {
  const s = await encender({ CARTESIA_API_KEY: "" });
  assert.equal((await llamar(s)).status, 503);
  await s.apagar();
});

test("entrega la dirección con la ficha de un solo uso, nunca la clave, y respeta el tope diario", async () => {
  const c = await cartesiaFalsa();
  const s = await encender({ CARTESIA_API_KEY: "secreta", CARTESIA_URL: c.url, HOTEL_AGENTE: "agente", HOTEL_LLAMADAS_POR_DIA: "1" });
  const r = await llamar(s);
  assert.equal(r.status, 200);
  assert.equal(new URL(r.json.url).searchParams.get("access_token"), "ficha");
  assert.ok(!JSON.stringify(r.json).includes("secreta"));
  assert.deepEqual(c.pedidos, [{ ruta: "/v1/agents/websocket/agente/sessions", clave: "secreta", version: "2026-08-14" }]);
  assert.equal((await llamar(s)).status, 429);
  assert.equal(c.pedidos.length, 1);
  await s.apagar(); c.cerrar();
});

test("si Cartesia falla, lo dice y esa llamada no cuenta para el tope", async () => {
  const c = await cartesiaFalsa(401);
  const s = await encender({ CARTESIA_API_KEY: "secreta", CARTESIA_URL: c.url, HOTEL_LLAMADAS_POR_DIA: "1" });
  assert.equal((await llamar(s)).status, 502);
  assert.equal((await llamar(s)).status, 502);
  await s.apagar(); c.cerrar();
});
