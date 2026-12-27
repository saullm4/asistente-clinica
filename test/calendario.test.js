// La agenda y Google Calendar deben quedar iguales, sin importar en cuál de los dos se haga el cambio.
// Contra el archivo y, con DATABASE_URL_PRUEBAS, también contra PostgreSQL.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { encenderGoogle } from "./google-falso.js";
import { encender } from "./servidor.js";

const BASE = process.env.DATABASE_URL_PRUEBAS, SERVICIO = "Consulta de valoración";
const dia = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const utc = (fecha, hora) => new Date(`${fecha}T${hora}:00-06:00`).toISOString(); // Ciudad de México
async function hasta(cumple, que) {
  for (let i = 0; i < 100; i++) { if (await cumple()) return; await new Promise((r) => setTimeout(r, 50)); }
  assert.fail(`no pasó: ${que}`);
}
const ciclos = () => new Promise((r) => setTimeout(r, 500));

for (const [nombre, env] of [["archivo", {}], ["PostgreSQL", { DATABASE_URL: BASE }]]) {
  describe(`Google Calendar: ${nombre}`, { skip: nombre === "PostgreSQL" && !BASE && "falta DATABASE_URL_PRUEBAS" }, () => {
    let s, g, fecha;
    const panel = async (ruta, cuerpo) => (await s.pedir(`/api/panel${ruta}`, cuerpo, { "x-clave": "panel" })).json;
    const agendar = async (hora, extra) => s.llamada("agendar", { nombre: "Luis Gil", telefono: "5544445555", servicio: SERVICIO, fecha, hora, ...extra });
    const libres = async (f = fecha) => (await s.llamada("horarios", { servicio: SERVICIO, fecha: f })).horarios;
    const cita = async (folio) => (await s.panel()).citas.find((c) => c.id === folio);
    const enGoogle = (folio) => g.eventos.get(`cita${folio}`);
    const llegó = (folio, hora) => hasta(() => enGoogle(folio)?.start.dateTime === utc(fecha, hora), `cita ${folio} en Google a las ${hora}`);

    before(async () => {
      if (env.DATABASE_URL) {
        const c = new pg.Client(BASE);
        await c.connect(); await c.query("DROP TABLE IF EXISTS cierres, llamadas, citas, mensajes, conversaciones, eventos"); await c.end();
      }
      g = await encenderGoogle();
      s = await encender({ ...env, ...g.env });
      for (let i = 2; i < 20 && !fecha; i++) if ((await libres(dia(i))).length >= 14) fecha = dia(i);
      await hasta(async () => (await s.panel()).google.conectado, "conectar");
      assert.match(s.salida(), /\[google\] calendario conectado/);
    });
    after(async () => { await s.apagar(); g.apagar(); });

    test("una cita nueva, cambiada y cancelada por Sofía pasa igual a Google", async () => {
      const { cita: { folio } } = await agendar("09:00");
      await llegó(folio, "09:00");
      const e = enGoogle(folio);
      assert.equal(e.summary, `Luis Gil · ${SERVICIO}`);
      assert.equal(e.end.dateTime, utc(fecha, "09:30"));
      assert.match(e.description, /\+525544445555/);
      assert.equal((await s.llamada("cambiar", { quien_llama: "+525544445555", folio, fecha, hora: "10:00" })).ok, true);
      await llegó(folio, "10:00");
      assert.equal((await s.llamada("cancelar", { quien_llama: "+525544445555", folio })).ok, true);
      await hasta(() => enGoogle(folio).status === "cancelled", "borrar el evento");
      await ciclos();
      assert.equal((await cita(folio)).estado, "cancelada");
    });

    test("lo que el doctor anota no se ofrece ni se acepta, y nadie que llame se entera del motivo", async () => {
      const junta = g.anotar(utc(fecha, "11:15"), 60, { summary: "Asunto personal" });
      const r = await agendar("11:30"); // sin esperar la siguiente lectura
      assert.ok(r.error);
      assert.doesNotMatch(JSON.stringify(r), /personal/i);
      const h = await libres();
      assert.ok(h.includes("10:30") && !h.includes("11:00") && !h.includes("12:00") && h.includes("12:30"));
      assert.match((await panel("/cita", { nombre: "Rosa Vega", telefono: "5522223333", servicio: SERVICIO, fecha, hora: "11:30" })).aviso, /Google Calendar \(Asunto personal\)/);
      g.cambiar(junta.id, { status: "cancelled" });
      await hasta(async () => (await libres()).includes("11:30"), "liberar la hora");
    });

    test("todo el día ocupado cierra el día; lo marcado como libre o rechazado no estorba", async () => {
      const e = g.anotar(utc(fecha, "09:00"), 60, { start: { date: fecha }, end: { date: dia(Math.round((Date.parse(fecha) - Date.parse(dia(0))) / 864e5) + 1) } });
      await hasta(async () => (await libres()).length === 0, "cerrar el día");
      g.cambiar(e.id, { transparency: "transparent" });
      await hasta(async () => (await libres()).length >= 14, "abrir el día");
      g.cambiar(e.id, { transparency: "opaque", attendees: [{ self: true, responseStatus: "declined" }] });
      await ciclos();
      assert.ok((await libres()).length >= 14);
      g.eventos.delete(e.id);
    });

    test("si el doctor mueve o borra una cita en Google, cambia en la agenda y queda anotado", async () => {
      const { cita: { folio } } = await agendar("15:00");
      await llegó(folio, "15:00");
      g.cambiar(`cita${folio}`, { start: { dateTime: utc(fecha, "16:30") }, end: { dateTime: utc(fecha, "17:00") } });
      await hasta(async () => (await cita(folio)).hora === "16:30", "mover en la agenda");
      const h = await libres();
      assert.ok(h.includes("15:00") && !h.includes("16:30"));
      await ciclos();
      assert.equal((await cita(folio)).hora, "16:30");
      g.cambiar(`cita${folio}`, { status: "cancelled" });
      await hasta(async () => (await cita(folio)).estado === "cancelada", "cancelar en la agenda");
      const { eventos } = await s.panel();
      assert.equal(eventos.filter((e) => /desde Google Calendar/.test(e.detalle)).length, 2);
    });

    test("si la mueve encima de otra cita, regresa a su hora y se avisa", async () => {
      const a = (await agendar("15:00")).cita.folio, b = (await agendar("16:00", { nombre: "Ana Ruiz", telefono: "5566667777" })).cita.folio;
      await llegó(a, "15:00"); await llegó(b, "16:00");
      g.cambiar(`cita${a}`, { start: { dateTime: utc(fecha, "16:00") }, end: { dateTime: utc(fecha, "16:30") } });
      await hasta(async () => (await s.panel()).eventos.some((e) => /regresó a su hora/.test(e.detalle)), "avisar");
      await llegó(a, "15:00");
      assert.equal((await cita(a)).hora, "15:00");
      // Convertida en evento de todo el día: también regresa.
      g.cambiar(`cita${a}`, { start: { date: fecha }, end: { date: fecha } });
      await llegó(a, "15:00");
      assert.equal(enGoogle(a).start.date, undefined);
    });

    test("alargar una cita en Google aparta también ese tiempo", async () => {
      const { cita: { folio } } = await agendar("17:00", { nombre: "Eva Sol", telefono: "5577778888" });
      await llegó(folio, "17:00");
      g.cambiar(`cita${folio}`, { end: { dateTime: utc(fecha, "18:00") } });
      await hasta(async () => !(await libres()).includes("17:30"), "apartar lo alargado");
      assert.equal((await cita(folio)).hora, "17:00");
    });

    test("si Google se cae, se sigue agendando y al volver se ponen iguales", async () => {
      g.falla = 503;
      const t = Date.now();
      const { cita: { folio } } = await agendar("12:30", { nombre: "Raúl Paz", telefono: "5588889999" });
      assert.ok(folio && Date.now() - t < 3000);
      await hasta(async () => (await s.panel()).google.problema, "avisar del problema");
      g.falla = 0;
      await llegó(folio, "12:30");
      await hasta(async () => (await s.panel()).google.conectado, "volver a conectarse");
    });

    test("si Google tarda, la llamada no se queda esperando", async () => {
      g.tarda = true;
      const t = Date.now();
      assert.ok((await libres()).length);
      assert.ok((await agendar("13:00", { nombre: "Iris Mar", telefono: "5599990000" })).ok);
      assert.ok(Date.now() - t < 9000, `${Date.now() - t} ms`);
      g.tarda = false;
    });

    test("lo que cambió con el bot apagado se empareja al encender, sin duplicar", async () => {
      const { cita: { folio: quitada } } = await agendar("18:00", { nombre: "Leo Cruz", telefono: "5512121212" });
      const { cita: { folio: perdida } } = await agendar("18:30", { nombre: "Mía Ríos", telefono: "5513131313" });
      await hasta(() => enGoogle(quitada) && enGoogle(perdida), "llegar a Google");
      await s.apagar();
      g.cambiar(`cita${quitada}`, { status: "cancelled" });
      g.eventos.delete(`cita${perdida}`);
      s = await encender({ ...env, ...g.env, dir: s.dir });
      await hasta(async () => enGoogle(perdida) && (await cita(quitada)).estado === "cancelada", "emparejar");
      const vigentes = (await s.panel()).citas.filter((c) => c.estado === "confirmada").map((c) => `cita${c.id}`).sort();
      await hasta(() => JSON.stringify(g.vivos().map((e) => e.id).sort()) === JSON.stringify(vigentes), "mismas citas en los dos");
    });

    test("en reposo solo lee: no escribe en Google una y otra vez", async () => {
      await ciclos();
      g.pedidos.length = 0;
      await ciclos();
      assert.ok(g.pedidos.length > 0);
      assert.deepEqual(g.pedidos.filter((p) => p !== "GET "), []);
    });
  });
}

test("si algo falta al conectar, el panel dice qué hacer y la agenda sigue funcionando", async () => {
  const g = await encenderGoogle();
  const probar = async (cambios, permiso, espera) => {
    g.permiso = permiso;
    const s = await encender({ ...g.env, ...cambios });
    await hasta(async () => (await s.panel()).google.problema, "decir el problema");
    assert.match((await s.panel()).google.problema, espera);
    assert.doesNotMatch(s.salida(), /PRIVATE KEY/);
    let r;
    for (let i = 2; !r?.ok; i++) r = await s.llamada("agendar", { nombre: "Luis Gil", telefono: "5544445555", servicio: SERVICIO, fecha: dia(i), hora: "10:00" });
    await s.apagar();
  };
  await probar({ GOOGLE_CLAVE: '{"client_email": "sofia' }, "writer", /archivo \.json/);
  await probar({ GOOGLE_CALENDARIO_ID: "" }, "writer", /GOOGLE_CALENDARIO_ID/);
  await probar({}, "none", /Compártelo con sofia@prueba/);
  await probar({}, "reader", /permiso para hacer cambios/);
  g.apagar();
  const s = await encender({ GOOGLE_CLAVE: "", GOOGLE_CALENDARIO_ID: "" });
  assert.equal((await s.panel()).google, null);
  await s.apagar();
});
