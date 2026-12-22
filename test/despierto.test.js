import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { encender } from "./servidor.js";

async function visitas(extra) {
  const rutas = [];
  const publico = http.createServer((req, res) => { rutas.push(req.url); res.end("{}"); });
  await new Promise((r) => publico.listen(0, r));
  const s = await encender({ RENDER_EXTERNAL_URL: `http://localhost:${publico.address().port}`, DESPIERTO_CADA_MS: "50", ...extra });
  await new Promise((r) => setTimeout(r, 500));
  await s.apagar();
  publico.closeAllConnections();
  publico.close();
  return rutas;
}

test("en Render se visita solo por su dirección pública, y solo a /salud", async () => {
  const rutas = await visitas();
  assert.ok(rutas.length >= 2);
  assert.ok(rutas.every((r) => r === "/salud"));
});

test("MANTENER_DESPIERTO=no lo apaga", async () => {
  assert.deepEqual(await visitas({ MANTENER_DESPIERTO: "no" }), []);
});
