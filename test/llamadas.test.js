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
        await c.query("DROP TABLE IF EXISTS cierres, llamadas, citas, mensajes, conversaciones, eventos");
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
      assert.equal((await s.llamada("cancelar", mio)).ya_estaba_cancelada, true);
      assert.ok((await s.llamada("cancelar", { folio, nombre: "Juan Pérez" })).error);
      assert.ok((await s.llamada("horarios", { servicio: "Consulta de valoración", fecha })).horarios.includes("12:00"));
    });

    test("vuelve a llamar para cancelar aunque el celular o el nombre hayan quedado mal", async () => {
      const llama_desde = "+525578901690";
      const nueva = async (hora) => (await s.llamada("agendar", datos({ hora, nombre: "Jesús Méndez", telefono: "5510142530", telefono_dictado: "5510142530", llama_desde }))).cita.folio;
      const formas = [
        { llama_desde, nombre: "Jesús Mendes" }, // mismo teléfono, celular mal guardado
        { telefono: "5510142530", nombre: "Jesus Méndes López" },
        { nombre: "Jesús Méndez" }, // desde otro teléfono, con su folio
      ];
      for (const [i, quien] of formas.entries()) {
        const folio = await nueva(["15:00", "15:30", "16:00"][i]);
        const r = await s.llamada("buscar", i === 2 ? { ...quien, folio } : quien);
        assert.deepEqual(r.citas.map((c) => c.folio), [folio], JSON.stringify(quien));
        assert.equal((await s.llamada("cancelar", { ...quien, folio })).ok, true);
        assert.ok((await s.llamada("buscar", { ...quien, folio })).error);
      }
      const folio = await nueva("16:30");
      for (const b of [{ llama_desde }, { folio }, { llama_desde, nombre: "Jesús" }, { llama_desde, folio, nombre: "Laura Torres" }]) {
        assert.ok((await s.llamada("buscar", b)).error, JSON.stringify(b));
        assert.ok((await s.llamada("cancelar", { folio, ...b })).error, JSON.stringify(b));
      }
    });

    test("un celular con dígitos de más se vuelve a pedir, y sin dictarlo se usa el que llama", async () => {
      const con = (extra) => s.llamada("agendar", datos({ hora: "17:00", nombre: "Rosa Díaz", ...extra }));
      assert.match((await con({ telefono: "551010142530" })).error, /10 dígitos/);
      assert.match((await con({ telefono: "5510142530", telefono_dictado: "Cinco cinco, diez diez, catorce veinticinco treinta." })).error, /12 dígitos/);
      assert.match((await con({ telefono: "5510142530", telefono_dictado: "cinco cinco diez catorce veinticinco treinta y uno" })).error, /55 10 14 25 31/);
      assert.match((await con({ telefono: "5521494057", llama_desde: "+524521494057" })).error, /no es el número desde el que llama/);
      assert.equal((await con({ telefono: "", llama_desde: "+525578901690" })).telefono_guardado, "5578901690");
    });

    test("la agenda entrega las horas ya listas para decir, cerca de lo que se pide", async () => {
      let dia; // uno completo y sin las citas de estas pruebas
      for (let i = 14; i < 29 && !dia; i++) if ((await s.llamada("horarios", { servicio: "Limpieza dental", fecha: manana(i) })).horarios.length >= 14) dia = manana(i);
      const pide = (prefiere) => s.llamada("horarios", { servicio: "Limpieza dental", fecha: dia, prefiere });
      const [toda, noche, temprano, exacta, comida] = await Promise.all([undefined, "noche", "Mañana", "10:30", "14:00"].map(pide));
      assert.equal(toda.horas_ofrecidas.length, 3);
      assert.match(temprano.ofrece, /^a las nueve de la mañana, a las .* de la mañana o a las .* de la mañana$/);
      assert.deepEqual([exacta.hay_lo_que_pidio, exacta.ofrece, exacta.horas_ofrecidas], [true, "a las diez y media de la mañana", ["10:30"]]);
      assert.equal(comida.hay_lo_que_pidio, false);
      for (const r of [toda, noche, temprano, exacta, comida]) assert.ok(r.horas_ofrecidas.every((h) => r.horarios.includes(h)));
    });

    test("el precio y el total salen de la agenda", async () => {
      const h = await s.llamada("horarios", { servicio: "Resina (empaste)", fecha });
      assert.equal(h.precio, 950);
      const r = await s.llamada("agendar", datos({ servicio: "Resina (empaste)", hora: "18:00", nombre: "Luis Gil", piezas: 2 }));
      assert.equal(r.cita.precio, 1900);
      assert.equal((await s.panel()).citas.find((c) => c.id === r.cita.folio).notas, "2 piezas");
      assert.equal((await s.llamada("cancelar", { folio: r.cita.folio, nombre: "Luis Gil" })).ok, true);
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
