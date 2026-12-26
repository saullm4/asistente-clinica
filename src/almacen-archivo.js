// Guarda todo en un archivo JSON. Solo para pruebas y demos: en un servidor sin disco
// propio (Render gratis) el archivo se borra cada vez que se reinicia.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const vacio = () => ({ citas: [], cierres: [], conversaciones: {}, eventos: [], solicitudes: [], llamadas: [], bloqueados: [] });

export async function crearArchivo(dir) {
  const archivo = path.join(dir, "db.json");
  let db = vacio();
  if (fs.existsSync(archivo)) db = { ...vacio(), ...JSON.parse(fs.readFileSync(archivo, "utf8")) };

  function guardar() {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(archivo + ".tmp", JSON.stringify(db, null, 2));
    fs.renameSync(archivo + ".tmp", archivo);
  }
  const copia = (x) => (x ? structuredClone(x) : null);
  const buscar = (id) => db.citas.find((c) => c.id === id);
  const inicio = (c) => new Date(c.inicioUTC).getTime();
  const fin = (c) => inicio(c) + c.duracion * 60000;
  const activas = () => db.citas.filter((c) => c.estado === "confirmada");
  const choca = (cita) => activas().some((c) => c.id !== cita.id && inicio(cita) < fin(c) && fin(cita) > inicio(c));
  const cerrado = (cita) => db.cierres.some((x) => inicio(cita) < Date.parse(x.fin) && fin(cita) > Date.parse(x.inicio));
  const conv = (telefono) => (db.conversaciones[telefono] ??= { telefono, nombre: null, mensajes: [], ultimoMensajePaciente: null });

  return {
    permanente: false,
    async cerrar() {},

    // ---------- Citas ----------
    async citasDeFecha(fecha) { return copia(activas().filter((c) => c.fecha === fecha)); },
    async citasDeTelefonos(telefonos) {
      return copia(activas().filter((c) => telefonos.includes(c.telefono)).sort((a, b) => inicio(a) - inicio(b)));
    },
    async citasLlamandoDesde(telefonos) {
      return copia(activas().filter((c) => telefonos.includes(c.llamadaDesde)).sort((a, b) => inicio(a) - inicio(b)));
    },
    async citasDesde(iso) { return copia(db.citas.filter((c) => c.inicioUTC >= iso).sort((a, b) => inicio(a) - inicio(b))); },
    async citasEntre(desde, hasta) { return copia(db.citas.filter((c) => c.inicioUTC >= desde && c.inicioUTC < hasta)); },
    async buscarCita(id) { return copia(buscar(id)); },
    async existeFolio(id) { return Boolean(buscar(id)); },
    // Regresa null si choca con otra cita o con un horario bloqueado (salvo que recepción decida ponerla ahí).
    async agregarCita(cita, { sobreCierre = false } = {}) {
      if (choca(cita) || (!sobreCierre && cerrado(cita))) return null;
      db.citas.push(structuredClone(cita));
      guardar();
      return copia(cita);
    },
    async moverCita(id, { fecha, hora, inicioUTC }, { sobreCierre = false } = {}) {
      const c = buscar(id), nueva = { ...c, inicioUTC };
      if (!c || c.estado !== "confirmada" || choca(nueva) || (!sobreCierre && cerrado(nueva))) return null;
      Object.assign(c, { fecha, hora, inicioUTC, recordatorios: {} });
      guardar();
      return copia(c);
    },
    async cancelarCita(id) {
      const c = buscar(id);
      if (!c || c.estado !== "confirmada") return null;
      Object.assign(c, { estado: "cancelada", canceladaEn: new Date().toISOString() });
      guardar();
      return copia(c);
    },

    // ---------- Horarios bloqueados ----------
    async cierresEntre(desde, hasta) {
      return copia(db.cierres.filter((x) => x.inicio < hasta && x.fin > desde).sort((a, b) => a.inicio.localeCompare(b.inicio)));
    },
    async agregarCierre({ inicio, fin, motivo }) {
      const fila = { id: String(crypto.randomInt(1e8, 1e9)), inicio, fin, motivo };
      db.cierres.push(fila);
      guardar();
      return copia(fila);
    },
    async quitarCierre(id) {
      const x = db.cierres.find((y) => y.id === id);
      if (x) { db.cierres = db.cierres.filter((y) => y !== x); guardar(); }
      return copia(x);
    },

    // ---------- Recordatorios ----------
    async apartarRecordatorio(id, minutos) {
      const c = buscar(id);
      if (!c || c.estado !== "confirmada" || c.recordatorios?.[minutos]) return false;
      c.recordatorios = { ...c.recordatorios, [minutos]: "enviando" };
      guardar();
      return true;
    },
    async marcarRecordatorio(id, minutos, valor) {
      const c = buscar(id);
      if (!c) return;
      c.recordatorios = { ...c.recordatorios, [minutos]: valor };
      guardar();
    },

    // ---------- Conversaciones ----------
    async conversacion(telefono) {
      const c = db.conversaciones[telefono];
      return c ? { telefono, nombre: c.nombre, pausadoPorHumano: Boolean(c.pausadoPorHumano), ultimoMensajePaciente: c.ultimoMensajePaciente } : null;
    },
    async historial(telefono, limite) { return copia(db.conversaciones[telefono]?.mensajes ?? []).slice(-limite); },
    async agregarMensaje(telefono, role, content, nombre) {
      const c = conv(telefono), ts = new Date().toISOString();
      c.mensajes = [...c.mensajes, { role, content, ts }].slice(-200);
      if (role === "user") c.ultimoMensajePaciente = ts;
      if (nombre) c.nombre = nombre;
      guardar();
    },
    async conversaciones() {
      return Object.values(db.conversaciones)
        .map((c) => ({ telefono: c.telefono, nombre: c.nombre, pausado: Boolean(c.pausadoPorHumano), mensajes: copia(c.mensajes.slice(-60)) }))
        .sort((a, b) => (b.mensajes.at(-1)?.ts || "").localeCompare(a.mensajes.at(-1)?.ts || "")).slice(0, 100);
    },
    async pausar(telefono, pausado) { conv(telefono).pausadoPorHumano = pausado; guardar(); },

    // ---------- Bitácora ----------
    async registrarEvento(tipo, detalle) {
      db.eventos = [{ tipo, detalle, ts: new Date().toISOString() }, ...db.eventos].slice(0, 300);
      guardar();
    },
    async eventos(limite) { return copia(db.eventos.slice(0, limite)); },

    // ---------- Llamadas ----------
    async guardarLlamada(l) {
      const previa = db.llamadas.find((x) => x.id === l.id);
      if (previa) return copia(previa);
      const fila = { ...structuredClone(l), motivo: null, resumen: "", noSupo: [] };
      db.llamadas.push(fila);
      guardar();
      return copia(fila);
    },
    async clasificarLlamada(id, { motivo, resumen, noSupo }) {
      const l = db.llamadas.find((x) => x.id === id);
      if (!l) return;
      Object.assign(l, { motivo, resumen, noSupo });
      guardar();
    },
    async descartarSospecha(id) {
      const l = db.llamadas.find((x) => x.id === id && x.motivo === "sospechosa");
      if (l) { l.motivo = "otro"; guardar(); }
      return Boolean(l);
    },
    async bloquear(telefono) { if (!db.bloqueados.includes(telefono)) { db.bloqueados.unshift(telefono); guardar(); } },
    async desbloquear(telefono) { db.bloqueados = db.bloqueados.filter((t) => t !== telefono); guardar(); },
    async estaBloqueado(telefono) { return db.bloqueados.includes(telefono); },
    async bloqueados() { return copia(db.bloqueados); },
    async llamadasEntre(desde, hasta) { return copia(db.llamadas.filter((l) => l.inicio >= desde && l.inicio < hasta)); },
    async citasCreadasEntre(desde, hasta) { return copia(db.citas.filter((c) => c.creada >= desde && c.creada < hasta)); },

    // ---------- Solicitudes del hotel ----------
    async guardarSolicitud(s) {
      const ts = new Date().toISOString(), previa = db.solicitudes.find((x) => x.id === s.id);
      const fila = { ...structuredClone(s), id: s.id ?? String(crypto.randomInt(1e8, 1e9)), creada: previa?.creada ?? ts, actualizada: ts };
      db.solicitudes = [fila, ...db.solicitudes.filter((x) => x.id !== fila.id)];
      guardar();
      return copia(fila);
    },
    async solicitudes(limite) { return copia([...db.solicitudes].sort((a, b) => b.actualizada.localeCompare(a.actualizada)).slice(0, limite)); },
    async solicitudesDe({ telefonos, llamadaId }) {
      return copia(db.solicitudes.filter((s) => telefonos.includes(s.telefono) || (llamadaId && s.llamadaId === llamadaId)));
    },
    async marcarSolicitud(id, atendida) {
      const s = db.solicitudes.find((x) => x.id === id);
      if (!s) return null;
      s.atendida = atendida;
      guardar();
      return copia(s);
    },

    // Limpia la demo de la clínica; las solicitudes del hotel se quedan.
    async borrarTodo() { db = { ...vacio(), solicitudes: db.solicitudes }; guardar(); },
  };
}
