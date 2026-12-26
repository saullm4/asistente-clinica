// Guarda todo en PostgreSQL. Las citas sobreviven a reinicios y la propia base impide
// que dos citas se encimen, aunque dos clientes llamen al mismo tiempo.
import pg from "pg";

const TABLAS = `
CREATE TABLE IF NOT EXISTS citas (
  id text PRIMARY KEY,
  telefono text NOT NULL,
  nombre text NOT NULL,
  servicio text NOT NULL,
  precio integer NOT NULL,
  duracion integer NOT NULL CHECK (duracion > 0),
  fecha date NOT NULL,
  hora time NOT NULL,
  inicio timestamptz NOT NULL,
  fin timestamptz NOT NULL,
  notas text NOT NULL DEFAULT '',
  estado text NOT NULL DEFAULT 'confirmada' CHECK (estado IN ('confirmada', 'cancelada')),
  canal text NOT NULL,
  llamada_id text,
  creada timestamptz NOT NULL DEFAULT now(),
  cancelada_en timestamptz,
  recordatorios jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT citas_sin_encimar EXCLUDE USING gist (tstzrange(inicio, fin) WITH &&) WHERE (estado = 'confirmada')
);
ALTER TABLE citas ADD COLUMN IF NOT EXISTS llamada_desde text;
CREATE INDEX IF NOT EXISTS citas_telefono ON citas (telefono) WHERE estado = 'confirmada';
CREATE INDEX IF NOT EXISTS citas_inicio ON citas (inicio);
CREATE TABLE IF NOT EXISTS cierres (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inicio timestamptz NOT NULL,
  fin timestamptz NOT NULL CHECK (fin > inicio),
  motivo text NOT NULL DEFAULT '',
  creado timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cierres_fin ON cierres (fin);
CREATE TABLE IF NOT EXISTS conversaciones (
  telefono text PRIMARY KEY,
  nombre text,
  pausado boolean NOT NULL DEFAULT false,
  ultimo_mensaje_paciente timestamptz
);
CREATE TABLE IF NOT EXISTS mensajes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  telefono text NOT NULL REFERENCES conversaciones ON DELETE CASCADE,
  role text NOT NULL,
  content text NOT NULL,
  ts timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mensajes_telefono ON mensajes (telefono, id DESC);
CREATE TABLE IF NOT EXISTS eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo text NOT NULL,
  detalle text NOT NULL,
  ts timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS llamadas (
  id text PRIMARY KEY,
  desde text,
  inicio timestamptz NOT NULL,
  segundos integer NOT NULL CHECK (segundos >= 0),
  motivo text,
  resumen text NOT NULL DEFAULT '',
  no_supo jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS llamadas_inicio ON llamadas (inicio);
CREATE TABLE IF NOT EXISTS bloqueados (
  telefono text PRIMARY KEY,
  creado timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS citas_creada ON citas (creada);
CREATE TABLE IF NOT EXISTS hotel_solicitudes (
  id bigint GENERATED ALWAYS AS IDENTITY (START WITH 1001) PRIMARY KEY,
  telefono text NOT NULL,
  llamada_id text,
  atendida boolean NOT NULL DEFAULT false,
  datos jsonb NOT NULL,
  creada timestamptz NOT NULL DEFAULT now(),
  actualizada timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS hotel_solicitudes_telefono ON hotel_solicitudes (telefono);
CREATE INDEX IF NOT EXISTS hotel_solicitudes_llamada ON hotel_solicitudes (llamada_id);`;

const CITA = `id, telefono, nombre, servicio, precio, duracion, to_char(fecha, 'YYYY-MM-DD') AS fecha,
  to_char(hora, 'HH24:MI') AS hora, inicio, notas, estado, canal, llamada_id, llamada_desde, creada, cancelada_en, recordatorios`;
const aCita = (f) => f && {
  id: f.id, telefono: f.telefono, nombre: f.nombre, servicio: f.servicio, precio: f.precio, duracion: f.duracion,
  fecha: f.fecha, hora: f.hora, inicioUTC: f.inicio.toISOString(), notas: f.notas, estado: f.estado, canal: f.canal,
  llamadaId: f.llamada_id, llamadaDesde: f.llamada_desde, creada: f.creada.toISOString(), canceladaEn: f.cancelada_en?.toISOString() ?? null, recordatorios: f.recordatorios,
};
const aCierre = (f) => f && { id: f.id, inicio: f.inicio.toISOString(), fin: f.fin.toISOString(), motivo: f.motivo };
const aLlamada = (f) => ({ id: f.id, desde: f.desde, inicio: f.inicio.toISOString(), segundos: f.segundos, motivo: f.motivo, resumen: f.resumen, noSupo: f.no_supo });
const aMensaje = (m) => ({ role: m.role, content: m.content, ts: m.ts.toISOString() });
const aSolicitud = (f) => f && {
  ...f.datos, id: f.id, telefono: f.telefono, llamadaId: f.llamada_id, atendida: f.atendida,
  creada: f.creada.toISOString(), actualizada: f.actualizada.toISOString(),
};
const ENCIMADA = "23P01"; // código de PostgreSQL cuando se viola citas_sin_encimar

export async function crearPostgres(url) {
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000 });
  pool.on("error", (e) => console.error("[base] conexión perdida, se abrirá otra:", e.message));

  const preparar = async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT pg_advisory_xact_lock(724001)"); // por si dos servidores arrancan a la vez
      await c.query(TABLAS);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  };
  // Si la base no contesta, el servidor no arranca: peor sería aceptar citas que se van a perder.
  for (let intento = 1; ; intento++) {
    try { await preparar(); break; } catch (e) {
      console.error(`[base] intento ${intento} de 5: ${e.message}`);
      if (intento === 5) { await pool.end(); throw new Error("No se pudo conectar a la base de datos (revisa DATABASE_URL)"); }
      await new Promise((r) => setTimeout(r, intento * 1000));
    }
  }

  const filas = async (sql, datos) => (await pool.query(sql, datos)).rows;
  const siNoSeEncima = async (sql, datos) => {
    try { return aCita((await filas(sql, datos))[0]) ?? null; } catch (e) {
      if (e.code === ENCIMADA) return null;
      throw e;
    }
  };

  return {
    permanente: true,
    cerrar: () => pool.end(),

    // ---------- Citas ----------
    async citasDeFecha(fecha) { return (await filas(`SELECT ${CITA} FROM citas WHERE fecha = $1 AND estado = 'confirmada'`, [fecha])).map(aCita); },
    async citasDeTelefonos(telefonos) {
      return (await filas(`SELECT ${CITA} FROM citas WHERE telefono = ANY($1) AND estado = 'confirmada' ORDER BY inicio`, [telefonos])).map(aCita);
    },
    async citasLlamandoDesde(telefonos) {
      return (await filas(`SELECT ${CITA} FROM citas WHERE llamada_desde = ANY($1) AND estado = 'confirmada' ORDER BY inicio`, [telefonos])).map(aCita);
    },
    async citasDesde(iso) { return (await filas(`SELECT ${CITA} FROM citas WHERE inicio >= $1 ORDER BY inicio`, [iso])).map(aCita); },
    async citasEntre(desde, hasta) { return (await filas(`SELECT ${CITA} FROM citas WHERE inicio >= $1 AND inicio < $2`, [desde, hasta])).map(aCita); },
    async buscarCita(id) { return aCita((await filas(`SELECT ${CITA} FROM citas WHERE id = $1`, [id]))[0]) ?? null; },
    async existeFolio(id) { return (await filas("SELECT 1 FROM citas WHERE id = $1", [id])).length > 0; },
    // Regresan null si choca con otra cita o con un horario bloqueado (salvo que recepción decida ponerla ahí).
    agregarCita: (c, { sobreCierre = false } = {}) => siNoSeEncima(
      `INSERT INTO citas (id, telefono, nombre, servicio, precio, duracion, fecha, hora, inicio, fin, notas, canal, llamada_id, llamada_desde)
       SELECT $1, $2, $3, $4, $5::int, $6::int, $7::date, $8::time, $9::timestamptz, $9::timestamptz + make_interval(mins => $6::int), $10, $11, $12, $13
       WHERE $14::boolean OR NOT EXISTS (SELECT 1 FROM cierres WHERE inicio < $9::timestamptz + make_interval(mins => $6::int) AND fin > $9::timestamptz)
       RETURNING ${CITA}`,
      [c.id, c.telefono, c.nombre, c.servicio, c.precio, c.duracion, c.fecha, c.hora, c.inicioUTC, c.notas, c.canal, c.llamadaId, c.llamadaDesde, sobreCierre]),
    moverCita: (id, { fecha, hora, inicioUTC }, { sobreCierre = false } = {}) => siNoSeEncima(
      `UPDATE citas SET fecha = $2, hora = $3, inicio = $4::timestamptz, fin = $4::timestamptz + make_interval(mins => duracion), recordatorios = '{}'
       WHERE id = $1 AND estado = 'confirmada'
         AND ($5::boolean OR NOT EXISTS (SELECT 1 FROM cierres x WHERE x.inicio < $4::timestamptz + make_interval(mins => citas.duracion) AND x.fin > $4::timestamptz))
       RETURNING ${CITA}`, [id, fecha, hora, inicioUTC, sobreCierre]),
    async cancelarCita(id) {
      return aCita((await filas(`UPDATE citas SET estado = 'cancelada', cancelada_en = now() WHERE id = $1 AND estado = 'confirmada' RETURNING ${CITA}`, [id]))[0]) ?? null;
    },

    // ---------- Horarios bloqueados ----------
    async cierresEntre(desde, hasta) { return (await filas("SELECT * FROM cierres WHERE inicio < $2 AND fin > $1 ORDER BY inicio", [desde, hasta])).map(aCierre); },
    async agregarCierre({ inicio, fin, motivo }) {
      return aCierre((await filas("INSERT INTO cierres (inicio, fin, motivo) VALUES ($1, $2, $3) RETURNING *", [inicio, fin, motivo]))[0]);
    },
    async quitarCierre(id) {
      if (!/^\d{1,15}$/.test(id)) return null;
      return aCierre((await filas("DELETE FROM cierres WHERE id = $1 RETURNING *", [id]))[0]) ?? null;
    },

    // ---------- Recordatorios ----------
    async apartarRecordatorio(id, minutos) {
      return (await filas(`UPDATE citas SET recordatorios = recordatorios || jsonb_build_object($2::text, 'enviando')
        WHERE id = $1 AND estado = 'confirmada' AND NOT recordatorios ? $2::text RETURNING id`, [id, String(minutos)])).length > 0;
    },
    async marcarRecordatorio(id, minutos, valor) {
      await pool.query("UPDATE citas SET recordatorios = recordatorios || jsonb_build_object($2::text, $3::text) WHERE id = $1", [id, String(minutos), valor]);
    },

    // ---------- Conversaciones ----------
    async conversacion(telefono) {
      const [c] = await filas("SELECT * FROM conversaciones WHERE telefono = $1", [telefono]);
      return c ? { telefono, nombre: c.nombre, pausadoPorHumano: c.pausado, ultimoMensajePaciente: c.ultimo_mensaje_paciente?.toISOString() ?? null } : null;
    },
    async historial(telefono, limite) {
      return (await filas("SELECT role, content, ts FROM mensajes WHERE telefono = $1 ORDER BY id DESC LIMIT $2", [telefono, limite])).reverse().map(aMensaje);
    },
    async agregarMensaje(telefono, role, content, nombre) {
      await pool.query(
        `INSERT INTO conversaciones (telefono, nombre, ultimo_mensaje_paciente) VALUES ($1, $2, CASE WHEN $3 THEN now() END)
         ON CONFLICT (telefono) DO UPDATE SET nombre = COALESCE(EXCLUDED.nombre, conversaciones.nombre),
           ultimo_mensaje_paciente = COALESCE(EXCLUDED.ultimo_mensaje_paciente, conversaciones.ultimo_mensaje_paciente)`,
        [telefono, nombre || null, role === "user"]);
      await pool.query("INSERT INTO mensajes (telefono, role, content) VALUES ($1, $2, $3)", [telefono, role, content]);
    },
    async conversaciones() {
      const lista = await filas(`SELECT c.telefono, c.nombre, c.pausado, m.mensajes FROM conversaciones c
        CROSS JOIN LATERAL (SELECT json_agg(json_build_object('role', role, 'content', content, 'ts', ts) ORDER BY id) AS mensajes, max(id) AS ultimo
          FROM (SELECT * FROM mensajes WHERE telefono = c.telefono ORDER BY id DESC LIMIT 60) x) m
        ORDER BY m.ultimo DESC NULLS LAST LIMIT 100`);
      return lista.map((c) => ({ ...c, mensajes: c.mensajes ?? [] }));
    },
    async pausar(telefono, pausado) {
      await pool.query("INSERT INTO conversaciones (telefono, pausado) VALUES ($1, $2) ON CONFLICT (telefono) DO UPDATE SET pausado = EXCLUDED.pausado", [telefono, pausado]);
    },

    // ---------- Bitácora ----------
    async registrarEvento(tipo, detalle) { await pool.query("INSERT INTO eventos (tipo, detalle) VALUES ($1, $2)", [tipo, detalle]); },
    async eventos(limite) {
      return (await filas("SELECT tipo, detalle, ts FROM eventos ORDER BY id DESC LIMIT $1", [limite])).map((e) => ({ ...e, ts: e.ts.toISOString() }));
    },

    // ---------- Llamadas ----------
    async guardarLlamada({ id, desde, inicio, segundos }) {
      await pool.query("INSERT INTO llamadas (id, desde, inicio, segundos) VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING", [id, desde, inicio, segundos]);
      return aLlamada((await filas("SELECT * FROM llamadas WHERE id = $1", [id]))[0]);
    },
    async clasificarLlamada(id, { motivo, resumen, noSupo }) {
      await pool.query("UPDATE llamadas SET motivo = $2, resumen = $3, no_supo = $4 WHERE id = $1", [id, motivo, resumen, JSON.stringify(noSupo)]);
    },
    async descartarSospecha(id) { return (await filas("UPDATE llamadas SET motivo = 'otro' WHERE id = $1 AND motivo = 'sospechosa' RETURNING id", [id])).length > 0; },
    async bloquear(telefono) { await pool.query("INSERT INTO bloqueados (telefono) VALUES ($1) ON CONFLICT DO NOTHING", [telefono]); },
    async desbloquear(telefono) { await pool.query("DELETE FROM bloqueados WHERE telefono = $1", [telefono]); },
    async estaBloqueado(telefono) { return (await filas("SELECT 1 FROM bloqueados WHERE telefono = $1", [telefono])).length > 0; },
    async bloqueados() { return (await filas("SELECT telefono FROM bloqueados ORDER BY creado DESC")).map((f) => f.telefono); },
    async llamadasEntre(desde, hasta) { return (await filas("SELECT * FROM llamadas WHERE inicio >= $1 AND inicio < $2", [desde, hasta])).map(aLlamada); },
    async citasCreadasEntre(desde, hasta) { return (await filas(`SELECT ${CITA} FROM citas WHERE creada >= $1 AND creada < $2`, [desde, hasta])).map(aCita); },

    // ---------- Solicitudes del hotel ----------
    async guardarSolicitud({ id, telefono, llamadaId, atendida, creada, actualizada, ...datos }) {
      const [f] = id == null
        ? await filas("INSERT INTO hotel_solicitudes (telefono, llamada_id, atendida, datos) VALUES ($1, $2, $3, $4) RETURNING *", [telefono, llamadaId, atendida, datos])
        : await filas("UPDATE hotel_solicitudes SET telefono = $2, atendida = $3, datos = $4, actualizada = now() WHERE id = $1 RETURNING *", [id, telefono, atendida, datos]);
      return aSolicitud(f);
    },
    async solicitudes(limite) { return (await filas("SELECT * FROM hotel_solicitudes ORDER BY actualizada DESC LIMIT $1", [limite])).map(aSolicitud); },
    async solicitudesDe({ telefonos, llamadaId }) {
      return (await filas("SELECT * FROM hotel_solicitudes WHERE telefono = ANY($1) OR llamada_id = $2 ORDER BY actualizada DESC", [telefonos, llamadaId || null])).map(aSolicitud);
    },
    async marcarSolicitud(id, atendida) {
      if (!/^\d{1,15}$/.test(id)) return null;
      return aSolicitud((await filas("UPDATE hotel_solicitudes SET atendida = $2 WHERE id = $1 RETURNING *", [id, atendida]))[0]) ?? null;
    },

    // Limpia la demo de la clínica; las solicitudes del hotel se quedan.
    async borrarTodo() { await pool.query("TRUNCATE citas, cierres, mensajes, conversaciones, eventos, llamadas, bloqueados"); },
  };
}
