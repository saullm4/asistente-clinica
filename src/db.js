// Dónde se guardan citas, conversaciones y bitácora:
// - con DATABASE_URL, en PostgreSQL (permanente; lo que va con clientes reales)
// - sin DATABASE_URL, en data/db.json (pruebas y demos)
import crypto from "node:crypto";
import path from "node:path";
import { crearArchivo } from "./almacen-archivo.js";
import { crearPostgres } from "./almacen-postgres.js";

const almacen = process.env.DATABASE_URL
  ? await crearPostgres(process.env.DATABASE_URL)
  : await crearArchivo(process.env.DATA_DIR || path.resolve("data"));

export const {
  permanente, cerrar,
  citasDeFecha, citasDeTelefonos, citasLlamandoDesde, citasDesde, citasEntre, buscarCita, agregarCita, moverCita, cancelarCita,
  cierresEntre, agregarCierre, quitarCierre,
  apartarRecordatorio, marcarRecordatorio,
  conversacion, historial, agregarMensaje, conversaciones, pausar,
  registrarEvento, eventos, borrarTodo,
  guardarLlamada, clasificarLlamada, llamadasEntre, citasCreadasEntre,
  descartarSospecha, bloquear, desbloquear, estaBloqueado, bloqueados,
  guardarSolicitud, solicitudes, solicitudesDe, marcarSolicitud,
} = almacen;

// Folio de seis dígitos: fácil de dictar y de anotar por teléfono.
export async function nuevoFolio() {
  for (;;) {
    const folio = String(crypto.randomInt(100000, 1000000));
    if (!(await almacen.existeFolio(folio))) return folio;
  }
}

const MAX_TURNOS = 20; // mensajes recientes que se le mandan a la IA
export async function historialParaIA(telefono) {
  const msgs = await historial(telefono, MAX_TURNOS);
  while (msgs.length && msgs[0].role !== "user") msgs.shift(); // siempre empieza el paciente
  return msgs.map(({ role, content }) => ({ role, content }));
}
