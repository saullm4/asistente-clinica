// Las mismas pruebas contra el archivo y contra PostgreSQL.
// Para incluir PostgreSQL: DATABASE_URL_PRUEBAS=postgres://… npm test   (¡borra todo lo que haya en esa base!)
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { encender } from "./servidor.js";

const BASE = process.env.DATABASE_URL_PRUEBAS;
const manana = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

for (const [nombre, env] of [["archivo", {}], ["PostgreSQL", { DATABASE_URL: BASE }]]) {
  describe(nombre, { skip: nombre === "PostgreSQL" && !BASE && "falta DATABASE_URL_PRUEBAS" }, () => {
    let s, fecha, horas;
    const datos = (extra) => ({ servicio: "Consulta de valoración", fecha, nombre: "María López Ruiz", telefono: "55 1111 2222", ...extra });

    before(async () => {
      if (env.DATABASE_URL) {
        const c = new pg.Client(BASE);
        await c.connect();
        await c.query("DROP TABLE IF EXISTS citas, mensajes, conversaciones, eventos");
        await c.end();
      }
      s = await encender(env);
      // Primer día con agenda completa a partir de pasado mañana.
      for (let i = 2; i < 12; i++) {
        const r = await s.llamada("horarios", { servicio: "Consulta de valoración", fecha: manana(i) });
        if (r.horarios.length >= 14) { fecha = r.fecha; horas = r.horarios; break; }
      }
      assert.ok(fecha);
    });
    after(() => s.apagar());

    test("sin la clave no se puede tocar la agenda", async () => {
      assert.equal((await s.pedir("/api/llamadas/agendar", datos({ hora: "09:00" }))).status, 401);
      assert.equal((await s.pedir("/api/llamadas/buscar", {}, { "x-clave-llamadas": "otra" })).status, 401);
    });

    test("agenda, quita la hora de los horarios libres y aparece en el panel", async () => {
      const r = await s.llamada("agendar", datos({ hora: "9:00", llamada_id: "conv_1" }));
      assert.equal(r.ok, true);
      assert.match(r.cita.folio, /^\d{6}$/);
      assert.equal(r.recordatorio_por_whatsapp, false);
      const libres = await s.llamada("horarios", { servicio: "Consulta de valoración", fecha });
      assert.ok(!libres.horarios.includes("09:00"));
      const cita = (await s.panel()).citas.find((c) => c.id === r.cita.folio);
      assert.equal(cita.canal, "llamada");
      assert.equal(cita.telefono, "525511112222");
      assert.equal(cita.hora, "09:00");
    });

    test("repetir la misma petición no duplica la cita ni dice que está ocupado", async () => {
      const a = await s.llamada("agendar", datos({ hora: "09:00" }));
      assert.equal(a.ok, true);
      assert.equal((await s.panel()).citas.length, 1);
    });

    test("diez llamadas al mismo tiempo por la misma hora: solo una la gana", async () => {
      const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => s.llamada("agendar", datos({ hora: "11:00", nombre: `Cliente Número${i}`, telefono: `553333000${i}` }))));
      assert.equal(rs.filter((r) => r.ok).length, 1);
      assert.ok(rs.filter((r) => !r.ok).every((r) => r.error.includes("no está disponible") && !r.horarios_disponibles.includes("11:00")));
    });

    test("un servicio largo no se encima con una cita que empieza después", async () => {
      const r = await s.llamada("agendar", datos({ servicio: "Blanqueamiento", hora: "10:00", nombre: "Otro Cliente", telefono: "5544445555" }));
      assert.ok(r.error);
    });

    test("las citas siguen ahí después de un apagón", async () => {
      const antes = (await s.panel()).citas;
      await s.apagar();
      s = await encender({ ...env, dir: s.dir });
      assert.deepEqual((await s.panel()).citas, antes);
    });

    test("solo ve la cita quien llama de ese número o sabe el número y el nombre completo", async () => {
      assert.equal((await s.llamada("buscar", { quien_llama: "+525511112222" })).citas.length, 1);
      assert.equal((await s.llamada("buscar", { quien_llama: "5215511112222" })).citas.length, 1);
      assert.equal((await s.llamada("buscar", { quien_llama: "+525599998888", telefono: "5511112222", nombre: "maria lopez" })).citas.length, 1);
      for (const b of [{}, { telefono: "5511112222" }, { telefono: "5511112222", nombre: "María" }, { telefono: "5511112222", nombre: "Juan Pérez" }, { quien_llama: "{{system__caller_id}}" }, { quien_llama: null }])
        assert.ok((await s.llamada("buscar", b)).error, JSON.stringify(b));
    });

    test("cambiar y cancelar", async () => {
      const { folio } = (await s.llamada("buscar", { quien_llama: "+525511112222" })).citas[0];
      const mio = { folio, quien_llama: "+525511112222" };
      assert.ok((await s.llamada("cancelar", { folio, quien_llama: "+525599998888" })).error);
      assert.ok((await s.llamada("cambiar", { ...mio, fecha, hora: "11:00" })).error, "esa hora ya está ocupada");
      const r = await s.llamada("cambiar", { ...mio, fecha, hora: "12:00" });
      assert.equal(r.cita.hora, "12:00");
      const libres = (await s.llamada("horarios", { servicio: "Consulta de valoración", fecha })).horarios;
      assert.ok(libres.includes("09:00") && !libres.includes("12:00"));
      assert.equal((await s.llamada("cancelar", mio)).ok, true);
      assert.ok((await s.llamada("cancelar", mio)).error);
      assert.ok((await s.llamada("horarios", { servicio: "Consulta de valoración", fecha })).horarios.includes("12:00"));
    });

    test("datos incompletos o imposibles se rechazan con una explicación", async () => {
      for (const mal of [{ telefono: "12345" }, { nombre: "" }, { hora: "03:00" }, { hora: "" }, { fecha: "2027-02-30" }, { fecha: "2020-01-01" }, { servicio: "" }, { telefono: "" }])
        assert.ok((await s.llamada("agendar", datos({ hora: "10:00", ...mal }))).error, JSON.stringify(mal));
      const pasada = await s.llamada("horarios", { servicio: "Limpieza dental", fecha: "2020-01-01" });
      assert.ok(pasada.siguiente_dia_con_lugar.horarios.length);
    });

    test("el recado queda en el panel", async () => {
      assert.equal((await s.llamada("recado", { nombre: "Ana", telefono: "5512345678", mensaje: "Quiere factura" })).ok, true);
      assert.ok((await s.panel()).eventos.some((e) => e.tipo === "recado" && e.detalle.includes("5512345678")));
    });

    test("con citas permanentes se apagan el simulador y el borrado total", async () => {
      const esperado = env.DATABASE_URL ? 403 : 200;
      assert.equal((await s.pedir("/api/simular/abc")).status, esperado);
      assert.equal((await s.pedir("/api/panel/borrar-todo", {}, { "x-clave": "panel" })).status, esperado);
    });
  });
}

test("si la base de datos no responde, el servidor no arranca", async () => {
  await assert.rejects(encender({ DATABASE_URL: "postgres://nadie@127.0.0.1:1/nada" }), /No se pudo conectar/);
});

describe("clave de Cartesia", () => {
  const CARTESIA = "clave-larga-de-prueba-para-cartesia";
  const con = (clave) => ({ authorization: `Bearer ${clave}` });

  test("abre la agenda sin quitarle el acceso a ElevenLabs", async () => {
    const s = await encender({ LLAMADAS_CLAVE_CARTESIA: CARTESIA });
    try {
      const pide = { servicio: "Consulta de valoración", fecha: manana(3) };
      assert.equal((await s.pedir("/api/llamadas/horarios", pide, con(CARTESIA))).status, 200);
      assert.equal((await s.pedir("/api/llamadas/horarios", pide, con("otra"))).status, 401);
      assert.ok((await s.llamada("horarios", pide)).horarios);
    } finally { await s.apagar(); }
  });

  test("vacía o demasiado corta no abre nada", async () => {
    for (const clave of ["", "corta"]) {
      const s = await encender({ LLAMADAS_CLAVE_CARTESIA: clave });
      try { assert.equal((await s.pedir("/api/llamadas/buscar", {}, con(clave))).status, 401); } finally { await s.apagar(); }
    }
  });
});
