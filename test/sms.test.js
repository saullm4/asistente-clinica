import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { encenderGoogle } from "./google-falso.js";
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
  const s = await encender({ SMS_CLAVE: "clave-sms", API_SMS: "", SMS_URL: `http://localhost:${t.address().port}`, SMS_PRUEBA: "", TELEFONO_NUMERO: "", WA_PLANTILLA_RECORDATORIO: "", ...extra });
  let cita;
  for (let i = 3; i < 12 && !cita; i++) {
    const { horarios = [] } = await s.llamada("horarios", { servicio: "Limpieza dental", fecha: manana(i) });
    if (horarios.length) cita = await s.llamada("agendar", { servicio: "Limpieza dental", fecha: manana(i), hora: horarios[0], nombre: "José Ñúñez", telefono: "55 1111 2222" });
  }
  for (let i = 0; i < 100 && !/confirmacion|Confirmación/.test(JSON.stringify((await s.panel()).eventos)) && extra?.SMS_CLAVE !== ""; i++) await new Promise((r) => setTimeout(r, 30));
  const confirmacion = pedidos.shift();
  const recordar = async () => (await s.pedir(`/api/panel/recordatorio/${cita.cita.folio}`, {}, { "x-clave": "panel" })).json;
  return { s, confirmacion, pedidos, cita, recordar, fin: async () => { await s.apagar(); t.closeAllConnections(); t.close(); } };
}

const BIEN = [200, { success: true, code: "sms_11" }];

test("manda un solo SMS claro, sin enlaces, sin acentos y sin decir el servicio", async () => {
  const m = await montar(BIEN);
  assert.equal(m.cita.confirmacion_por_sms, true);
  assert.match(m.confirmacion.message, /^Clinica Dental Sonrisa Plena: Jose, agendamos su cita para el \w+ \d+ de \w+ a las /);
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
  assert.equal(m.cita.confirmacion_por_sms, false);
  assert.match((await m.recordar()).via, /prueba/);
  assert.equal(m.pedidos[0].sandbox, 1);
  await m.fin();
});

test("sin clave de SMS todo sigue como antes", async () => {
  const m = await montar(BIEN, { SMS_CLAVE: "" });
  assert.equal(m.cita.confirmacion_por_sms, false);
  assert.equal((await m.recordar()).via, "texto");
  assert.equal(m.pedidos.length, 0);
  await m.fin();
});

test("el SMS cabe en uno solo aun con nombre, fecha y clínica largos", async () => {
  const { textoSMS } = await import("../src/recordatorios.js");
  const { clinica } = await import("../src/agenda.js");
  clinica.nombre = "Centro Odontológico Especializado San Francisco del Valle";
  const t = textoSMS({ nombre: "Maximilianoalejandro Ruiz", fecha: "2099-09-30", hora: "12:30" }, { confirmacion: true });
  assert.match(t, /miercoles 30 de septiembre a las 12:30 pm/);
  const c = textoSMS({ nombre: "Maximilianoalejandro Ruiz", fecha: "2099-09-30", hora: "12:30" }, { cancelacion: true });
  assert.ok(t.length <= 160 && c.length <= 160, `${t.length} y ${c.length}`);
});

test("repetir la petición no manda otra confirmación, y cambiar la cita sí", async () => {
  const m = await montar(BIEN);
  const { fecha, hora, folio } = m.cita.cita;
  const datos = { servicio: "Limpieza dental", fecha, hora, nombre: "José Ñúñez", telefono: "55 1111 2222" };
  assert.equal((await m.s.llamada("agendar", datos)).cita.folio, folio);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(m.pedidos.length, 0);
  const { horarios } = await m.s.llamada("horarios", { servicio: "Limpieza dental", fecha });
  assert.equal((await m.s.llamada("cambiar", { ...datos, folio, hora: horarios.at(-1) })).confirmacion_por_sms, true);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(m.pedidos.length, 1);
  assert.match(m.pedidos[0].message, /agendamos su cita para/);
  await m.fin();
});

test("una cita para muy pronto recibe la confirmación y no otro recordatorio igual", async () => {
  const m = await montar(BIEN);
  const enMinutos = (min) => { const d = new Date(Date.now() + min * 60000); const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value])); return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` }; };
  const r = await m.s.pedir("/api/panel/cita", { nombre: "Ana Ruiz", telefono: "5533334444", servicio: "Consulta de valoración", ...enMinutos(25 * 60), confirmado: true }, { "x-clave": "panel" });
  assert.equal(r.json.ok, true, JSON.stringify(r.json));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(m.pedidos.length, 1);
  const c = (await m.s.panel()).citas.find((x) => x.nombre === "Ana Ruiz");
  assert.equal(c.recordatorios[1440], "omitido");
  await m.fin();
});

test("el recordatorio de mañana dice la fecha, porque la ñ no sale en el SMS", async () => {
  const { textoSMS } = await import("../src/recordatorios.js");
  const { ahoraLocal, sumarDias } = await import("../src/agenda.js");
  assert.match(textoSMS({ nombre: "María Ruiz", fecha: sumarDias(ahoraLocal().fecha, 1), hora: "10:00" }), /Maria, su cita es el \w+ \d+ de \w+ a las 10:00 am/);
});

async function esperar(cumple, que) {
  for (let i = 0; i < 100; i++) { if (await cumple()) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail(`no pasó: ${que}`);
}

test("al cancelar en el panel o por teléfono le llega un solo SMS", async () => {
  const m = await montar(BIEN);
  const { fecha, folio } = m.cita.cita;
  assert.equal((await m.s.pedir(`/api/panel/cita/${folio}/cancelar`, {}, { "x-clave": "panel" })).json.ok, true);
  await esperar(() => m.pedidos.length === 1, "avisar la cancelación");
  assert.match(m.pedidos[0].message, /Jose, cancelamos su cita del \w+ \d+ de \w+ a las .* Para agendar otra llame al/);
  await m.s.pedir(`/api/panel/cita/${folio}/cancelar`, {}, { "x-clave": "panel" });
  const { horarios } = await m.s.llamada("horarios", { servicio: "Limpieza dental", fecha });
  const datos = { nombre: "Luis Gil", telefono: "5544445555" };
  const otra = await m.s.llamada("agendar", { ...datos, servicio: "Limpieza dental", fecha, hora: horarios[0] });
  await esperar(() => m.pedidos.length === 2, "confirmar la otra");
  assert.equal((await m.s.llamada("cancelar", { ...datos, folio: otra.cita.folio })).ok, true);
  await m.s.llamada("cancelar", { ...datos, folio: otra.cita.folio }); // la misma petición otra vez
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(m.pedidos.length, 3);
  assert.match(m.pedidos[2].message, /Luis, cancelamos su cita del/);
  await m.fin();
});

test("mover o borrar la cita en Google Calendar le avisa al paciente una sola vez", async () => {
  const g = await encenderGoogle();
  const m = await montar(BIEN, g.env);
  const id = `cita${m.cita.cita.folio}`;
  await esperar(() => g.eventos.get(id), "llegar a Google");
  assert.match(g.eventos.get(id).description, /le llega un SMS/);
  const mas = (x, min) => ({ ...x, dateTime: new Date(Date.parse(x.dateTime) + min * 60000).toISOString() });
  const e = g.eventos.get(id);
  g.cambiar(id, { start: mas(e.start, 60), end: mas(e.end, 60) });
  await esperar(() => m.pedidos.length === 1, "confirmar el cambio");
  assert.match(m.pedidos[0].message, /agendamos su cita para/);
  g.cambiar(id, { status: "cancelled" });
  await esperar(() => m.pedidos.length === 2, "avisar la cancelación");
  assert.match(m.pedidos[1].message, /cancelamos su cita del/);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(m.pedidos.length, 2);
  await m.fin(); g.apagar();
});
