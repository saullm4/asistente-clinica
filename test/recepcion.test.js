// La recepcionista anota citas en el panel mientras la asistente contesta llamadas: nunca deben dar la misma hora.
// Contra el archivo y, con DATABASE_URL_PRUEBAS, también contra PostgreSQL.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { encender } from "./servidor.js";

const BASE = process.env.DATABASE_URL_PRUEBAS, SERVICIO = "Consulta de valoración";
const dia = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

for (const [nombre, env] of [["archivo", {}], ["PostgreSQL", { DATABASE_URL: BASE }]]) {
  describe(`recepción: ${nombre}`, { skip: nombre === "PostgreSQL" && !BASE && "falta DATABASE_URL_PRUEBAS" }, () => {
    let s, fecha, otra;
    const panel = async (ruta, cuerpo) => (await s.pedir(`/api/panel${ruta}`, cuerpo, { "x-clave": "panel" })).json;
    const anotar = (hora, extra) => panel("/cita", { nombre: "Rosa Vega", telefono: "55 2222 3333", servicio: SERVICIO, fecha, hora, ...extra });
    const sofia = (hora, extra) => s.llamada("agendar", { nombre: "Luis Gil", telefono: "5544445555", servicio: SERVICIO, fecha, hora, ...extra });
    const libres = async (f = fecha) => (await s.llamada("horarios", { servicio: SERVICIO, fecha: f })).horarios;
    const cita = async (id) => (await s.panel()).citas.find((c) => c.id === id);

    before(async () => {
      if (env.DATABASE_URL) {
        const c = new pg.Client(BASE);
        await c.connect(); await c.query("DROP TABLE IF EXISTS cierres, llamadas, citas, mensajes, conversaciones, eventos"); await c.end();
      }
      s = await encender(env);
      const llenos = [];
      for (let i = 2; i < 20 && llenos.length < 2; i++) if ((await libres(dia(i))).length >= 14) llenos.push(dia(i));
      [fecha, otra] = llenos;
      assert.ok(otra);
    });
    after(() => s.apagar());

    test("sin la clave del panel no se puede anotar ni bloquear", async () => {
      for (const ruta of ["/cita", "/cierre", "/cita/1/cambiar", "/cierre/1/quitar"]) assert.equal((await s.pedir(`/api/panel${ruta}`, {})).status, 401);
      assert.equal((await s.pedir("/api/panel/horarios?fecha=2027-01-01")).status, 401);
    });

    test("lo que anota recepción, Sofía ya no lo ofrece ni lo acepta, y al revés", async () => {
      const r = await anotar("10:15"); // recepción no está obligada a horas cerradas
      assert.equal(r.ok, true);
      const h = await libres();
      assert.ok(h.includes("09:30") && !h.includes("10:00") && !h.includes("10:30") && h.includes("11:00"));
      assert.ok((await sofia("10:00")).error);
      assert.equal((await cita(r.cita.folio)).canal, "recepcion");
      assert.equal((await sofia("11:00")).ok, true);
      const no = await anotar("11:15", { confirmado: true }); // ni confirmando se encima
      assert.match(no.error, /Luis Gil \(11:00 a\. m\. a 11:30 a\. m\.\)/);
    });

    test("recepción y muchas llamadas al mismo tiempo por la misma hora: solo una la gana", async () => {
      for (const hora of ["12:00", "12:30", "13:00"]) {
        const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? anotar(hora, { telefono: `553333000${i}`, confirmado: i % 4 === 1 }) : sofia(hora, { telefono: `553333000${i}` }))));
        assert.equal(rs.filter((r) => r.ok).length, 1, hora);
      }
    });

    test("cambiar una cita desde el panel libera la hora anterior y respeta las ocupadas", async () => {
      const { cita: { folio } } = await anotar("16:00", { nombre: "Ana Ruiz", telefono: "5566667777" });
      assert.match((await panel(`/cita/${folio}/cambiar`, { fecha, hora: "11:00", confirmado: true })).error, /Luis Gil/);
      assert.equal((await panel(`/cita/${folio}/cambiar`, { fecha, hora: "16:10" })).ok, true); // chocar consigo misma no cuenta
      assert.equal((await panel(`/cita/${folio}/cambiar`, { fecha, hora: "17:00" })).ok, true);
      const h = await libres();
      assert.ok(h.includes("16:00") && !h.includes("17:00"));
      // El paciente llama después y Sofía encuentra la cita que anotó recepción.
      const r = await s.llamada("buscar", { quien_llama: "+525566667777" });
      assert.deepEqual(r.citas.map((c) => [c.folio, c.hora]), [[folio, "17:00"]]);
    });

    test("fuera de horario o en la comida pide confirmar; datos malos se rechazan", async () => {
      assert.match((await anotar("14:00")).aviso, /comida/);
      assert.match((await anotar("20:00")).aviso, /fuera del horario/);
      assert.match((await anotar("10:00", { fecha: "2027-01-01" })).aviso ?? (await anotar("10:00", { fecha: "2027-01-01" })).error, /no abre|ya pasó/);
      assert.equal((await anotar("20:00", { confirmado: true })).ok, true);
      for (const mal of [{ nombre: "" }, { telefono: "123" }, { fecha: "" }, { fecha: "2027-02-30" }, { fecha: "2020-01-01" }, { hora: "" }, { hora: "25:00" }, { hora: "23:45" }, { servicio: "" }, { fecha: dia(500) }])
        assert.ok((await anotar("18:00", { confirmado: true, ...mal })).error, JSON.stringify(mal));
    });

    test("un horario bloqueado no se ofrece, no se agenda, y al quitarlo vuelve", async () => {
      assert.equal((await sofia("09:00", { fecha: otra, nombre: "Eva Sol", telefono: "5512121212" })).ok, true);
      const r = await panel("/cierre", { desde: { fecha: otra, hora: "09:00" }, hasta: { fecha: otra, hora: "11:15" }, motivo: "Junta" });
      assert.deepEqual(r, { ok: true, citasDentro: 1 });
      const p = await s.panel();
      assert.equal(p.cierres.length, 1);
      assert.match(p.cierres[0].cuando, /9:00 a\. m\. a 11:15 a\. m\./);
      assert.equal(p.citas.find((c) => c.nombre === "Eva Sol").enBloqueo, true); // sigue en pie, pero marcada
      const voz = await s.llamada("horarios", { servicio: SERVICIO, fecha: otra });
      assert.ok(!voz.horarios.includes("11:00") && voz.horarios[0] === "11:30");
      assert.ok(!JSON.stringify(voz).includes("Junta")); // el motivo no se le dice a quien llama
      assert.ok((await sofia("10:00", { fecha: otra })).error);
      const folio = p.citas.find((c) => c.nombre === "Eva Sol").id;
      assert.ok((await s.llamada("cambiar", { folio, quien_llama: "5512121212", fecha: otra, hora: "10:00" })).error);
      assert.match((await anotar("10:00", { fecha: otra })).aviso, /bloqueado \(Junta\)/);
      assert.equal((await anotar("10:00", { fecha: otra, confirmado: true })).ok, true);
      await panel(`/cierre/${p.cierres[0].id}/quitar`, {});
      assert.ok((await libres(otra)).includes("11:00"));
      assert.ok((await panel(`/cierre/${p.cierres[0].id}/quitar`, {})).error);
      assert.ok((await panel("/cierre/abc/quitar", {})).error);
    });

    test("vacaciones de dos semanas: Sofía ofrece el primer día después", async () => {
      const hasta = dia(16);
      assert.equal((await panel("/cierre", { desde: { fecha: dia(0), hora: "00:00" }, hasta: { fecha: hasta, hora: "24:00" } })).ok, true);
      const r = await s.llamada("horarios", { servicio: SERVICIO, fecha: otra });
      assert.deepEqual(r.horarios, []);
      assert.ok(r.siguiente_dia_con_lugar.fecha > hasta);
      const [c] = (await s.panel()).cierres;
      assert.match(c.cuando, / al /);
      await panel(`/cierre/${c.id}/quitar`, {});
      for (const mal of [{}, { desde: { fecha, hora: "12:00" }, hasta: { fecha, hora: "11:00" } }, { desde: { fecha: "2020-01-01", hora: "00:00" }, hasta: { fecha: "2020-01-02", hora: "24:00" } }, { desde: { fecha, hora: "" }, hasta: { fecha, hora: "10:00" } }])
        assert.ok((await panel("/cierre", mal)).error, JSON.stringify(mal));
    });

    test("el reporte solo cuenta lo que agendó la asistente", async () => {
      const citas = (await s.panel()).citas, mes = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
      const r = await panel(`/reporte/${mes}`);
      assert.equal(r.citas.total, citas.filter((c) => c.canal !== "recepcion").length);
      assert.ok(citas.some((c) => c.canal === "recepcion"));
    });
  });
}
