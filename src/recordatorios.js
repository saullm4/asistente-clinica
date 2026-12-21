// Recordatorios automáticos antes de cada cita.
import * as db from "./db.js";
import * as agenda from "./agenda.js";
import * as wa from "./whatsapp.js";
import { canalDe, enviarTexto } from "./canales.js";

// Minutos antes de la cita en que se manda cada recordatorio. Por defecto 24 h y 2 h.
const AVISOS = (process.env.RECORDATORIOS_MINUTOS || "1440,120").split(",").map((n) => Number(n.trim())).filter(Boolean);
const PLANTILLA = process.env.WA_PLANTILLA_RECORDATORIO; // nombre de plantilla aprobada (opcional)
const IDIOMA = process.env.WA_PLANTILLA_IDIOMA || "es_MX";
const VENTANA_MS = 24 * 60 * 60 * 1000;

function textoRecordatorio(cita, minutos) {
  const c = agenda.clinica;
  const cuando = `${agenda.fechaBonita(cita.fecha)} a las ${agenda.horaBonita(cita.hora)}`;
  const nombre = cita.nombre.split(" ")[0];
  if (minutos >= 600) {
    return `Hola ${nombre} 👋 Te recordamos tu cita de *${cita.servicio}* en ${c.nombre} el *${cuando}*\n\n¿Nos confirmas tu asistencia? Responde *SÍ* para confirmar o dime si necesitas cambiarla.`;
  }
  return `${nombre}, tu cita de *${cita.servicio}* es hoy a las *${agenda.horaBonita(cita.hora)}*. Te esperamos en ${c.direccion}.\n${c.mapa}`;
}

export async function enviarRecordatorio(cita, minutos, { forzar = false } = {}) {
  const texto = textoRecordatorio(cita, minutos);
  const conv = db.conversacion(cita.telefono);
  const dentroDeVentana = conv?.ultimoMensajePaciente && Date.now() - new Date(conv.ultimoMensajePaciente).getTime() < VENTANA_MS;
  const canal = canalDe(cita.telefono);
  let via = "texto";
  try {
    if (canal === "simulador") {
      via = "simulador";
    } else if (canal === "web") {
      // El paciente solo lo ve si vuelve a abrir el chat, así que se le pide al personal que llame.
      via = `solo en el chat web, llámale al ${cita.contacto}`;
    } else if (dentroDeVentana || (forzar && !PLANTILLA)) {
      await enviarTexto(cita.telefono, texto);
    } else if (canal === "twilio") {
      throw new Error("El paciente no ha escrito en 24 h y por Twilio no se le puede escribir primero. Llámale.");
    } else if (PLANTILLA) {
      via = "plantilla";
      await wa.enviarPlantilla(cita.telefono, PLANTILLA, IDIOMA, [cita.nombre.split(" ")[0], cita.servicio, `${agenda.fechaBonita(cita.fecha)} a las ${agenda.horaBonita(cita.hora)}`]);
    } else {
      throw new Error("El paciente no ha escrito en 24 h y no hay plantilla aprobada (WA_PLANTILLA_RECORDATORIO).");
    }
    db.agregarMensaje(cita.telefono, "assistant", texto);
    cita.recordatorios[minutos] = new Date().toISOString();
    db.actualizarCita(cita.id, { recordatorios: cita.recordatorios });
    db.registrarEvento("recordatorio", `${cita.nombre} · ${agenda.fechaBonita(cita.fecha)} ${agenda.horaBonita(cita.hora)} (${via})`);
    return { ok: true, via };
  } catch (e) {
    db.registrarEvento("error", `Recordatorio a ${cita.nombre}: ${e.message}`);
    return { ok: false, error: e.message };
  }
}

export async function revisar() {
  const ahora = Date.now();
  for (const cita of db.citasActivas()) {
    const inicio = new Date(cita.inicioUTC).getTime();
    if (inicio < ahora) continue;
    // El aviso más cercano que ya toca y no se ha enviado (no mandamos dos juntos).
    const pendientes = AVISOS.filter((m) => inicio - ahora <= m * 60000 && !cita.recordatorios?.[m]);
    if (!pendientes.length) continue;
    const m = Math.min(...pendientes);
    for (const otro of pendientes) cita.recordatorios[otro] ??= "omitido";
    await enviarRecordatorio(cita, m);
  }
}

export function iniciar() {
  setInterval(() => revisar().catch((e) => console.error("[recordatorios]", e)), 60 * 1000);
  console.log(`[recordatorios] activos: ${AVISOS.map((m) => (m >= 60 ? `${m / 60} h` : `${m} min`)).join(" y ")} antes de cada cita`);
}
