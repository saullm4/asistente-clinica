// Entrada con clave y Excel del panel. Contra el archivo y, con DATABASE_URL_PRUEBAS, también contra PostgreSQL.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import pg from "pg";
import { encender } from "./servidor.js";

const BASE = process.env.DATABASE_URL_PRUEBAS, CLAVE = "Señal de playa 25%";
const dia = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const hojas = (r) => { const z = unzipSync(new Uint8Array(r.archivo)); return [1, 2].map((n) => strFromU8(z[`xl/worksheets/sheet${n}.xml`])); };

for (const [nombre, env] of [["archivo", {}], ["PostgreSQL", { DATABASE_URL: BASE }]]) {
  describe(`panel: ${nombre}`, { skip: nombre === "PostgreSQL" && !BASE && "falta DATABASE_URL_PRUEBAS" }, () => {
    let s;
    const con = (clave = CLAVE, ip = "1.1.1.1") => ({ "x-clave": encodeURI(clave), "x-forwarded-for": ip });
    const bajar = async (desde, hasta, { ruta = "panel", cabeceras = con() } = {}) => {
      const r = await fetch(`${s.url}/api/${ruta}/excel?desde=${desde}&hasta=${hasta}`, { headers: cabeceras });
      return { status: r.status, tipo: r.headers.get("content-type"), nombre: r.headers.get("content-disposition"), archivo: await r.arrayBuffer() };
    };
    const anotar = (fecha, hora, extra) => s.pedir("/api/panel/cita", { nombre: "=1+1 <Rosa & Vega>", telefono: "55 2222 3333", servicio: "Limpieza dental", fecha, hora, confirmado: true, ...extra }, con());

    before(async () => {
      if (env.DATABASE_URL) {
        const c = new pg.Client(BASE);
        await c.connect(); await c.query("DROP TABLE IF EXISTS cierres, bloqueados, llamadas, citas, mensajes, conversaciones, eventos"); await c.end();
      }
      s = await encender({ PANEL_CLAVE: CLAVE, ...env });
    });
    after(() => s.apagar());

    test("el Excel trae las citas del rango, con las dos fechas incluidas y como texto seguro", async () => {
      const ids = [];
      for (const [f, h] of [[dia(5), "00:00"], [dia(6), "10:15"], [dia(7), "23:00"], [dia(8), "00:00"]]) ids.push((await anotar(f, h)).json.cita.folio);
      await s.pedir(`/api/panel/cita/${ids[1]}/cancelar`, {}, con());
      const r = await bajar(dia(5), dia(7));
      assert.equal(r.status, 200);
      assert.match(r.tipo, /spreadsheetml/);
      assert.ok(r.nombre.includes(`citas-${dia(5)}-a-${dia(7)}.xlsx`));
      const [citas] = hojas(r);
      assert.deepEqual(ids.map((id) => citas.includes(`>${id}<`)), [true, true, true, false]);
      assert.ok(citas.includes("2 citas confirmadas con valor de $1,600") && citas.includes("1 cancelada"));
      assert.ok(citas.includes("=1+1 &#60;Rosa &#38; Vega&#62;") && !citas.includes("<f>"));
      assert.ok(citas.includes(">5522223333<") && citas.includes("Recepción"));
      assert.ok(citas.includes(`<v>${Date.parse(dia(6)) / 864e5 + 25569}</v>`) && citas.includes(`<v>${(10 * 60 + 15) / 1440}</v>`));
      assert.ok((await s.pedir("/api/panel/estado", null, con())).json.eventos.some((e) => e.tipo === "excel_descargado"));
    });

    test("el Excel pide clave y un rango válido; el de ejemplo no trae datos reales", async () => {
      assert.equal((await bajar(dia(5), dia(7), { cabeceras: {} })).status, 401);
      for (const [a, b] of [[dia(7), dia(5)], ["", dia(5)], ["2026-02-30", dia(5)], [dia(0), dia(400)]]) assert.equal((await bajar(a, b)).status, 400);
      const e = await bajar(dia(-20), dia(20), { ruta: "ejemplo", cabeceras: {} });
      assert.equal(e.status, 200);
      const [citas, llamadas] = hojas(e);
      assert.ok(!citas.includes("5522223333") && citas.includes("Limpieza dental") && llamadas.includes("Agendar cita"));
    });

    test("frena a quien prueba muchas claves, sin afectar a otros ni contar la misma clave repetida", async () => {
      const entrar = async (clave, ip) => (await s.pedir("/api/panel/estado", null, con(clave, ip))).status;
      for (let i = 0; i < 30; i++) assert.equal(await entrar("anterior", "2.2.2.2"), 401);
      assert.equal(await entrar(CLAVE, "2.2.2.2"), 200);
      for (let i = 0; i < 20; i++) assert.equal(await entrar(`mala${i}`, "3.3.3.3"), 401);
      assert.equal(await entrar(CLAVE, "3.3.3.3"), 429);
      assert.equal(await entrar(CLAVE, "1.1.1.1"), 200);
    });
  });
}
