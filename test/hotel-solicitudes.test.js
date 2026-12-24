// Contra el archivo y, con DATABASE_URL_PRUEBAS, también contra PostgreSQL.
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { encender } from "./servidor.js";

const BASE = process.env.DATABASE_URL_PRUEBAS;
const HOTEL = "clave-de-prueba-del-hotel-larga";
const dentro = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

for (const [nombre, env] of [["archivo", {}], ["PostgreSQL", { DATABASE_URL: BASE }]]) {
  describe(`solicitudes del hotel: ${nombre}`, { skip: nombre === "PostgreSQL" && !BASE && "falta DATABASE_URL_PRUEBAS" }, () => {
    let s;
    const pedir = async (accion, cuerpo) => (await s.pedir(`/api/hotel/solicitudes/${accion}`, cuerpo, { authorization: `Bearer ${HOTEL}` })).json;
    const panel = async (ruta = "", cuerpo) => (await s.pedir(`/api/hotel/panel${ruta}`, cuerpo, { "x-clave": "panel-hotel" })).json;
    const una = async (id) => (await panel()).solicitudes.find((x) => x.id === id);
    const datos = (extra) => ({ nombre: "Jesús Ochoa Ruiz", telefono: "55 5432 4762", llegada: dentro(40), noches: 2, personas: 4, cama: "dos_camas_dobles", llamada_id: "ac_1", ...extra });

    before(async () => {
      if (env.DATABASE_URL) {
        const c = new pg.Client(BASE);
        await c.connect(); await c.query("DROP TABLE IF EXISTS hotel_solicitudes"); await c.end();
      }
      s = await encender({ HOTEL_CLAVE: HOTEL, HOTEL_PANEL_CLAVE: "panel-hotel", ...env });
    });
    after(() => s.apagar());

    test("cada puerta pide su propia clave", async () => {
      assert.equal((await s.pedir("/api/hotel/solicitudes/guardar", datos())).status, 401);
      assert.equal((await s.pedir("/api/hotel/panel", null, { "x-clave": "panel" })).status, 401); // la del panel de la clínica no abre el del hotel
      assert.equal((await s.pedir("/api/hotel/panel", null, { "x-clave": HOTEL })).status, 401);
    });

    test("guarda, no duplica si se repite, y sale en el panel del hotel pero no en el de la clínica", async () => {
      const a = await pedir("guardar", datos()), b = await pedir("guardar", datos());
      assert.equal(a.ok, true);
      assert.equal(b.solicitud.solicitud_id, a.solicitud.solicitud_id);
      const lista = (await panel()).solicitudes;
      assert.equal(lista.length, 1);
      assert.equal(lista[0].telefono, "525554324762");
      assert.equal(lista[0].atendida, false);
      const clinica = await s.panel();
      assert.ok(!JSON.stringify(clinica).includes("Ochoa"));
    });

    test("dos reservaciones distintas en la misma llamada son dos solicitudes", async () => {
      const r = await pedir("guardar", datos({ nombre: "Juan Camaney", telefono: "2222222222", llegada: dentro(70), noches: 1, personas: 1, cama: "una_cama_doble" }));
      assert.equal(r.ok, true);
      assert.equal((await panel()).solicitudes.length, 2);
    });

    test("quien vuelve a llamar puede cambiarla y cancelarla, y recepción lo ve como pendiente", async () => {
      const quien = { nombre: "jesus ochoa", telefono: "5554324762", llamada_id: "ac_2" };
      const [{ solicitud_id: id }] = (await pedir("buscar", quien)).solicitudes;
      await panel(`/${id}/atendida`, { atendida: true });
      assert.equal((await una(id)).atendida, true);

      const c = await pedir("cambiar", { ...quien, solicitud_id: id, noches: 3 });
      assert.equal(c.solicitud.noches, 3);
      assert.equal(c.solicitud.personas, 4); // lo que no se mencionó sigue igual
      let v = await una(id);
      assert.deepEqual([v.novedad, v.atendida, v.nombre], ["cambio", false, "Jesús Ochoa Ruiz"]);
      assert.match(v.antes, /2 noches/);

      assert.equal((await pedir("cancelar", { ...quien, solicitud_id: id })).ok, true);
      v = await una(id);
      assert.deepEqual([v.estado, v.novedad, v.atendida], ["cancelada", "cancelación", false]);
      assert.ok((await pedir("buscar", quien)).error);
      assert.ok((await pedir("cancelar", { ...quien, solicitud_id: id })).error);
    });

    test("nadie ve ni cancela la de otra persona", async () => {
      const { solicitud } = await pedir("guardar", datos({ llegada: dentro(50), llamada_id: "ac_3" }));
      const id = solicitud.solicitud_id;
      for (const quien of [{}, { telefono: "5554324762" }, { nombre: "Jesús Ochoa" }, { telefono: "5554324762", nombre: "Otra Persona" }, { telefono: "5554324762", nombre: "Jesús" }]) {
        assert.ok((await pedir("buscar", { ...quien, llamada_id: "ac_9" })).error, JSON.stringify(quien));
        assert.ok((await pedir("cancelar", { ...quien, solicitud_id: id, llamada_id: "ac_9" })).error);
      }
      assert.equal((await una(id)).estado, "activa");
    });

    test("datos incompletos o imposibles se rechazan con una explicación", async () => {
      const antes = (await panel()).solicitudes.length;
      for (const mal of [{ nombre: "Ana" }, { telefono: "12345" }, { llegada: "2020-01-01" }, { llegada: "2027-02-30" }, { llegada: dentro(900) }, { noches: 0 }, { noches: "dos" }, { personas: null }, { cama: "king" }, { cama: "toString" }])
        assert.ok((await pedir("guardar", datos({ ...mal, llamada_id: "ac_4" }))).error, JSON.stringify(mal));
      assert.equal((await panel()).solicitudes.length, antes);
    });

    test("el recado llega al panel", async () => {
      assert.equal((await pedir("recado", { nombre: "Ana", telefono: "5512345678", mensaje: "Olvidó una chamarra" })).ok, true);
      assert.ok((await panel()).solicitudes.some((x) => x.tipo === "recado" && x.mensaje.includes("chamarra")));
    });
  });
}

test("sin claves configuradas no abre ni la herramienta ni el panel", async () => {
  const s = await encender({ HOTEL_CLAVE: "", HOTEL_PANEL_CLAVE: "" });
  assert.equal((await s.pedir("/api/hotel/solicitudes/buscar", {}, { authorization: "Bearer " })).status, 401);
  assert.equal((await s.pedir("/api/hotel/panel", null, { "x-clave": "" })).status, 401);
  await s.apagar();
});
