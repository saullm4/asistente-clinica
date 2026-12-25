// Contra el archivo y, con DATABASE_URL_PRUEBAS, también contra PostgreSQL.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { encender } from "./servidor.js";

const BASE = process.env.DATABASE_URL_PRUEBAS, LLAVE = crypto.randomBytes(24), AGENTE = "agent_clinica";
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const mesLocal = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);

for (const [nombre, env] of [["archivo", {}], ["PostgreSQL", { DATABASE_URL: BASE }]]) {
  describe(`registro de llamadas: ${nombre}`, { skip: nombre === "PostgreSQL" && !BASE && "falta DATABASE_URL_PRUEBAS" }, () => {
    let s, ia, pedidos = [], fallar = false, motivo = "cita";
    const avisar = (data, llave = LLAVE) => {
      const cuerpo = { type: "call_ended", data }, hora = Math.floor(Date.now() / 1000);
      const f = crypto.createHmac("sha256", llave).update(`m.${hora}.${JSON.stringify(cuerpo)}`).digest("base64");
      return s.pedir("/api/corte", cuerpo, { "webhook-id": "m", "webhook-timestamp": String(hora), "webhook-signature": `v1,${f}` });
    };
    const llamada = (extra) => ({
      id: "ac_1", agent_id: AGENTE, status: "completed", start_time: new Date(Date.now() - 100000).toISOString(), end_time: new Date(Date.now() + 1000).toISOString(),
      telephony_params: { from: "+525511112222", to: "+525500000000", direction: "inbound", call_sid: "CAx" },
      transcript: [{ role: "assistant", text: "¿En qué le puedo ayudar?" }, { role: "user", text: "Quiero una cita, ¿hacen endodoncias?" }], ...extra,
    });
    const reporte = async (mes = mesLocal(new Date())) => (await s.pedir(`/api/panel/reporte/${mes}`, null, { "x-clave": "panel" })).json;

    before(async () => {
      if (env.DATABASE_URL) {
        const c = new pg.Client(BASE);
        await c.connect(); await c.query("DROP TABLE IF EXISTS cierres, bloqueados, llamadas, citas, mensajes, conversaciones, eventos"); await c.end();
      }
      ia = http.createServer((req, res) => {
        let b = ""; req.on("data", (d) => { b += d; }).on("end", () => {
          pedidos.push(JSON.parse(b));
          res.writeHead(fallar ? 400 : 200, { "content-type": "application/json" });
          res.end(JSON.stringify({ type: "message", role: "assistant", stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: JSON.stringify({ motivo, resumen: "Agendó una consulta.", no_supo: ["¿Hacen endodoncias?"] }) }] }));
        });
      });
      await new Promise((r) => ia.listen(0, r));
      s = await encender({ CARTESIA_WEBHOOK_SECRETO: `whsec_${LLAVE.toString("base64")}`, LLAMADAS_AGENTE: AGENTE, ANTHROPIC_BASE_URL: `http://localhost:${ia.address().port}`, ...env });
    });
    after(async () => { await s.apagar(); ia.closeAllConnections(); ia.close(); });

    test("guarda la llamada, la liga con su cita y suma minutos y valor", async () => {
      let r;
      for (let i = 1; i < 12 && !r?.ok; i++) {
        const fecha = new Date(Date.now() + i * 864e5).toISOString().slice(0, 10);
        const { horarios } = await s.llamada("horarios", { servicio: "Limpieza dental", fecha });
        if (horarios?.length) r = await s.llamada("agendar", { servicio: "Limpieza dental", fecha, hora: horarios[0], nombre: "María López", telefono: "55 1111 2222", quien_llama: "+525511112222" });
      }
      assert.equal(r.ok, true);
      assert.equal((await avisar(llamada())).status, 200);
      await espera(200);
      const m = await reporte();
      assert.deepEqual([m.llamadas, m.minutos, m.minutosIncluidos], [1, 2, 500]);
      assert.deepEqual(m.citas, { total: 1, porLlamada: 1, canceladas: 0, valor: 800 });
      assert.deepEqual(m.motivos, [{ nombre: "Agendar cita", total: 1 }]);
      assert.deepEqual(m.noSupo, [{ nombre: "¿Hacen endodoncias?", total: 1 }]);
      assert.equal(m.porHora.reduce((a, b) => a + b), 1);
      assert.deepEqual(m.ultimas[0].citas, [{ servicio: "Limpieza dental", precio: 800, cancelada: false }]);
      assert.equal(m.ultimas[0].desde, "525511112222");
      assert.ok(!JSON.stringify(m).includes("Quiero una cita")); // la conversación no se guarda
      await s.pedir(`/api/panel/cita/${r.cita.folio}/cancelar`, {}, { "x-clave": "panel" });
      assert.deepEqual((await reporte()).citas, { total: 1, porLlamada: 1, canceladas: 1, valor: 0 });
    });

    test("un aviso repetido no cuenta doble ni vuelve a gastar IA", async () => {
      const antes = pedidos.length;
      assert.equal((await avisar(llamada())).status, 200);
      await espera(100);
      assert.equal((await reporte()).llamadas, 1);
      assert.equal(pedidos.length, antes);
    });

    test("ignora firmas falsas, otros agentes, pruebas del navegador y llamadas que no empezaron", async () => {
      assert.equal((await avisar(llamada({ id: "ac_2" }), Buffer.from("otra"))).status, 401);
      for (const extra of [{ agent_id: "agent_hotel" }, { telephony_params: null }, { start_time: null }]) assert.equal((await avisar(llamada({ id: "ac_2", ...extra }))).status, 200);
      assert.equal((await reporte()).llamadas, 1);
    });

    test("si la IA falla, los minutos se cuentan igual; si colgó sin hablar, no se usa la IA", async () => {
      fallar = true;
      await avisar(llamada({ id: "ac_3", telephony_params: { from: null } }));
      await espera(200);
      const antes = pedidos.length;
      await avisar(llamada({ id: "ac_4", transcript: null }));
      await espera(100);
      const m = await reporte();
      assert.deepEqual([m.llamadas, m.minutos, pedidos.length], [3, 6, antes]); // 3 × 101 s = 303 s
      assert.deepEqual(m.motivos.map((x) => x.nombre).sort(), ["Agendar cita", "Colgó sin pedir nada", "Sin clasificar"]);
    });

    test("una llamada sospechosa sale en el panel, se puede bloquear su número y descartar", async () => {
      fallar = false; motivo = "sospechosa";
      const panel = (ruta, cuerpo) => s.pedir(`/api/panel${ruta}`, cuerpo, { "x-clave": "panel" });
      const ver = async () => (await panel("/sospechosas", null)).json;
      const entrar = (from) => {
        const cuerpo = { type: "call_initiation", data: { telephony_params: { from, call_sid: "x" } } }, hora = Math.floor(Date.now() / 1000);
        const f = crypto.createHmac("sha256", LLAVE).update(`m.${hora}.${JSON.stringify(cuerpo)}`).digest("base64");
        return s.pedir("/api/corte", cuerpo, { "webhook-id": "m", "webhook-timestamp": String(hora), "webhook-signature": `v1,${f}` });
      };
      const de = { from: "+525599998888" };
      await avisar(llamada({ id: "ac_s", telephony_params: de }));
      await espera(200);
      motivo = "cita";
      let v = await ver();
      assert.deepEqual(v.llamadas.map((l) => [l.id, l.desde, l.bloqueado]), [["ac_s", "525599998888", false]]);
      assert.ok((await panel("/estado", null)).json.eventos.some((e) => e.tipo === "llamada_sospechosa" && e.detalle.includes("525599998888")));
      assert.equal((await entrar(de.from)).status, 200); // marcarla no bloquea sola

      assert.equal((await s.pedir("/api/panel/bloqueo/525599998888", { bloqueado: true })).status, 401);
      assert.equal((await panel("/bloqueo/abc", { bloqueado: true })).status, 400);
      await panel("/bloqueo/525599998888", { bloqueado: true });
      assert.equal((await ver()).llamadas[0].bloqueado, true);
      assert.deepEqual([(await entrar(de.from)).status, (await entrar("+525511112222")).status, (await entrar(null)).status], [403, 200, 200]);
      const antes = (await reporte()).llamadas;
      await avisar(llamada({ id: "ac_t", status: "failed", telephony_params: de }));
      assert.equal((await reporte()).llamadas, antes); // la rechazada no cuenta minutos

      assert.equal((await panel("/sospechosas/ac_s/descartar", {})).json.ok, true);
      assert.equal((await panel("/sospechosas/ac_1/descartar", {})).json.ok, false);
      v = await ver();
      assert.deepEqual([v.llamadas, v.otrosBloqueados], [[], ["525599998888"]]);
      await panel("/bloqueo/525599998888", { bloqueado: false });
      assert.equal((await entrar(de.from)).status, 200);
      assert.deepEqual((await ver()).otrosBloqueados, []);
    });

    test("cada mes se corta a la medianoche de la clínica", async () => {
      await avisar(llamada({ id: "ac_5", transcript: null, start_time: "2026-11-01T05:59:00Z", end_time: "2026-11-01T06:01:00Z" })); // 31 de octubre, 11:59 p. m.
      assert.deepEqual([(await reporte("2026-10")).llamadas, (await reporte("2026-11")).llamadas], [1, 0]);
      assert.equal((await reporte("2026-10")).fueraDeHorario, 1);
    });

    test("el reporte pide clave y mes válido; el ejemplo es público y no toca datos reales", async () => {
      assert.equal((await s.pedir("/api/panel/reporte/2026-10")).status, 401);
      assert.equal((await s.pedir("/api/panel/reporte/2026-13", null, { "x-clave": "panel" })).status, 400);
      const e = (await s.pedir("/api/ejemplo/reporte/2026-11")).json;
      assert.equal(e.llamadas, 186);
      assert.ok(e.minutos > 200 && e.citas.valor > 0);
      assert.ok(!JSON.stringify(e).includes("525511112222"));
    });
  });
}
