import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { encender } from "./servidor.js";

const manana = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function montar(respuesta, extra) {
  const pedidos = [];
  const t = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => { b += d; }).on("end", () => {
      pedidos.push({ clave: req.headers.apikey, ...JSON.parse(b) });
      const [estado, cuerpo] = respuesta;
      res.writeHead(estado, { "content-type": "application/json" }); res.end(JSON.stringify(cuerpo));
    });
  });
  await new Promise((r) => t.listen(0, r));
  const s = await encender({ SMS_CLAVE: "clave-sms", SMS_URL: `http://localhost:${t.address().port}`, SMS_PRUEBA: "", TELEFONO_NUMERO: "", WA_PLANTILLA_RECORDATORIO: "", ...extra });
  let cita;
  for (let i = 3; i < 12 && !cita; i++) {
    const { horarios = [] } = await s.llamada("horarios", { servicio: "Limpieza dental", fecha: manana(i) });
    if (horarios.length) cita = await s.llamada("agendar", { servicio: "Limpieza dental", fecha: manana(i), hora: horarios[0], nombre: "José Ñúñez", telefono: "55 1111 2222" });
  }
  const recordar = async () => (await s.pedir(`/api/panel/recordatorio/${cita.cita.folio}`, {}, { "x-clave": "panel" })).json;
  return { s, pedidos, cita, recordar, fin: async () => { await s.apagar(); t.closeAllConnections(); t.close(); } };
}

const BIEN = [200, { success: true, code: "sms_11" }];

test("manda un solo SMS claro, sin enlaces, sin acentos y sin decir el servicio", async () => {
  const m = await montar(BIEN);
  assert.equal(m.cita.recordatorio_por_sms, true);
  assert.deepEqual(await m.recordar(), { ok: true, via: "SMS" });
  assert.equal(m.pedidos.length, 1);
  const { clave, numbers, country_code, message, sandbox } = m.pedidos[0];
  assert.deepEqual([clave, numbers, country_code, sandbox], ["clave-sms", "5511112222", "52", undefined]);
  assert.match(message, /^Clinica Dental Sonrisa Plena: Jose, su cita es el \w+ \d+ de \w+ a las \d+:\d\d [ap]m\. Para cambiarla llame al 55 1234 5678\.$/);
  assert.ok(message.length <= 160);
  assert.doesNotMatch(message, /http|limpieza/i);
  await m.fin();
});

test("si se acaba el saldo, lo dice en la bitácora", async () => {
  const m = await montar([200, { success: false, code: "sms_07", message: "Saldo insuficiente" }]);
  const r = await m.recordar();
  assert.equal(r.ok, false);
  assert.match(r.error, /se acabó el saldo/);
  assert.ok((await m.s.panel()).eventos.some((e) => e.tipo === "error" && /saldo/.test(e.detalle)));
  await m.fin();
});

test("el ensayo no manda nada ni promete el SMS", async () => {
  const m = await montar(BIEN, { SMS_PRUEBA: "si" });
  assert.equal(m.cita.recordatorio_por_sms, false);
  assert.match((await m.recordar()).via, /prueba/);
  assert.equal(m.pedidos[0].sandbox, 1);
  await m.fin();
});

test("sin clave de SMS todo sigue como antes", async () => {
  const m = await montar(BIEN, { SMS_CLAVE: "" });
  assert.equal(m.cita.recordatorio_por_sms, false);
  assert.equal((await m.recordar()).via, "texto");
  assert.equal(m.pedidos.length, 0);
  await m.fin();
});

test("el SMS cabe en uno solo aun con nombre, fecha y clínica largos", async () => {
  const { textoSMS } = await import("../src/recordatorios.js");
  const { clinica } = await import("../src/agenda.js");
  clinica.nombre = "Centro Odontológico Especializado San Francisco del Valle";
  const t = textoSMS({ nombre: "Maximilianoalejandro Ruiz", fecha: "2099-09-30", hora: "12:30" });
  assert.match(t, /miercoles 30 de septiembre a las 12:30 pm/);
  assert.ok(t.length <= 160, `${t.length}`);
});
