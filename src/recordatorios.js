// Recordatorios automáticos antes de cada cita.
import * as db from "./db.js";
import * as agenda from "./agenda.js";
import * as wa from "./whatsapp.js";
import * as sms from "./sms.js";
import { normalizarTelefono, variantes } from "./telefonos.js";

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

// El paciente no conoce el número del que llega: el texto dice qué clínica es, no lleva enlaces ni pide datos,
// y da un teléfono al que se puede llamar. Tampoco dice el servicio, porque cualquiera lo lee en la pantalla bloqueada.
const TELEFONO_CITAS = normalizarTelefono(process.env.TELEFONO_NUMERO).slice(-10).replace(/^(\d{2})(\d{4})(\d{4})$/, "$1 $2 $3") || agenda.clinica.telefono_humano;
export function textoSMS(cita, { confirmacion = false, cancelacion = false } = {}) {
  // La ñ se pierde en el SMS y "manana" se ve mal: se dice la fecha.
  const hoy = agenda.ahoraLocal().fecha;
  const dia = cita.fecha === hoy ? "hoy" : `el ${agenda.fechaBonita(cita.fecha)}`;
  const hora = agenda.horaBonita(cita.hora).replace("a. m.", "am").replace("p. m.", "pm");
  const nombre = sms.sinAcentos(cita.nombre).split(" ")[0].slice(0, 15);
  const clinica = agenda.clinica.nombre.slice(0, 32).trim();
  if (cancelacion) return sms.sinAcentos(`${clinica}: ${nombre}, cancelamos su cita ${dia === "hoy" ? "de hoy" : dia.replace("el ", "del ")} a las ${hora}. Para agendar otra llame al ${TELEFONO_CITAS}.`);
  return sms.sinAcentos(`${clinica}: ${nombre}, ${confirmacion ? "agendamos su cita para" : "su cita es"} ${dia} a las ${hora}. Para cambiarla llame al ${TELEFONO_CITAS}.`);
}

// WhatsApp solo deja escribir libremente a quien escribió en las últimas 24 h; a los demás, con plantilla aprobada.
// Quien agendó por llamada casi nunca ha escrito, así que sin plantilla no hay forma de recordarle.
export const puedeRecordarA = (telefono) => !telefono.startsWith("sim-") && wa.configurado && Boolean(PLANTILLA);

async function ultimoMensaje(telefono) {
  const convs = await Promise.all(variantes(telefono).map((t) => db.conversacion(t)));
  const vivas = convs.filter((c) => c?.ultimoMensajePaciente).sort((a, b) => b.ultimoMensajePaciente.localeCompare(a.ultimoMensajePaciente));
  return vivas[0] ?? null;
}

export async function enviarRecordatorio(cita, minutos, { forzar = false } = {}) {
  const texto = textoRecordatorio(cita, minutos);
  const conv = await ultimoMensaje(cita.telefono);
  const dentroDeVentana = conv && Date.now() - new Date(conv.ultimoMensajePaciente).getTime() < VENTANA_MS;
  let via;
  const porWhatsApp = async () => {
    if (!wa.configurado && sms.configurado) return null;
    if (dentroDeVentana) { await wa.enviarTexto(cita.telefono, texto); return "texto"; }
    if (!PLANTILLA) return null;
    await wa.enviarPlantilla(cita.telefono, PLANTILLA, IDIOMA, [cita.nombre.split(" ")[0], cita.servicio, `${agenda.fechaBonita(cita.fecha)} a las ${agenda.horaBonita(cita.hora)}`]);
    return "plantilla";
  };
  try {
    if (cita.telefono.startsWith("sim-")) {
      via = "simulador";
    } else if (sms.configurado) {
      // Primero WhatsApp si se puede (cuesta menos y se puede contestar); si no se puede o Meta lo rechaza, SMS.
      via = await porWhatsApp().catch((e) => { console.error(`[recordatorios] WhatsApp falló, va por SMS: ${e.message}`); return null; });
      if (!via) via = (await sms.enviar(cita.telefono, textoSMS(cita))).prueba ? "SMS de prueba, no se mandó" : "SMS";
    } else if (!(via = await porWhatsApp())) {
      if (!forzar) throw new Error(`no se puede mandar por WhatsApp porque no ha escrito en 24 h y falta la plantilla aprobada. Conviene llamarle al ${cita.telefono}`);
      await wa.enviarTexto(cita.telefono, texto);
      via = "texto";
    }
    await db.marcarRecordatorio(cita.id, minutos, new Date().toISOString());
    if (!via.startsWith("SMS")) await db.agregarMensaje(conv?.telefono ?? cita.telefono, "assistant", texto);
    await db.registrarEvento("recordatorio", `${cita.nombre} · ${agenda.fechaBonita(cita.fecha)} ${agenda.horaBonita(cita.hora)} (${via})`);
    return { ok: true, via };
  } catch (e) {
    if (!forzar) await db.marcarRecordatorio(cita.id, minutos, "fallido");
    await db.registrarEvento("error", `Recordatorio a ${cita.nombre}: ${e.message}`);
    return { ok: false, error: e.message };
  }
}

// Al agendar o cambiar una cita por teléfono, en recepción o en Google Calendar, el paciente recibe los datos por SMS.
// Quien agenda por WhatsApp ya los tiene en su chat.
const MUY_JUNTOS_MS = 3 * 60 * 60 * 1000;
export async function confirmar(folio) {
  if (!sms.configurado) return;
  try {
    const cita = await db.buscarCita(folio);
    // Se aparta antes de enviar: si la misma petición llega dos veces, sale un solo SMS. Al cambiar la cita se vuelve a permitir.
    if (!cita || cita.telefono.startsWith("sim-") || !(await db.apartarRecordatorio(cita.id, "confirmacion"))) return;
    const cuando = `${cita.nombre} · ${agenda.fechaBonita(cita.fecha)} ${agenda.horaBonita(cita.hora)}`;
    try {
      const { prueba } = await sms.enviar(cita.telefono, textoSMS(cita, { confirmacion: true }));
      await db.marcarRecordatorio(cita.id, "confirmacion", new Date().toISOString());
      await db.registrarEvento("confirmacion", `${cuando} (${prueba ? "SMS de prueba, no se mandó" : "SMS"})`);
    } catch (e) {
      await db.marcarRecordatorio(cita.id, "confirmacion", "fallido");
      await db.registrarEvento("error", `Confirmación a ${cita.nombre}: ${e.message}`);
      return; // el recordatorio sí se intenta después
    }
    // Un recordatorio que saldría enseguida diría lo mismo y costaría otro SMS.
    const faltan = new Date(cita.inicioUTC).getTime() - Date.now();
    for (const m of AVISOS) if (faltan <= m * 60000 + MUY_JUNTOS_MS) await db.marcarRecordatorio(cita.id, m, "omitido");
  } catch (e) { console.error("[confirmación]", e.message); }
}

// Cuando la clínica cancela (en el panel o en Google Calendar) el paciente no se entera por otro lado.
// Si cancela él mismo, Sofía o el chat ya se lo confirmaron.
export async function avisarCancelacion(folio) {
  if (!sms.configurado) return;
  try {
    const cita = await db.buscarCita(folio);
    if (!cita || cita.telefono.startsWith("sim-") || Date.parse(cita.inicioUTC) < Date.now()) return;
    try {
      const { prueba } = await sms.enviar(cita.telefono, textoSMS(cita, { cancelacion: true }));
      await db.registrarEvento("aviso_cancelacion", `${cita.nombre} · ${agenda.fechaBonita(cita.fecha)} ${agenda.horaBonita(cita.hora)} (${prueba ? "SMS de prueba, no se mandó" : "SMS"})`);
    } catch (e) {
      await db.registrarEvento("error", `No se le avisó a ${cita.nombre} que se canceló su cita, conviene llamarle al ${cita.telefono}: ${e.message}`);
    }
  } catch (e) { console.error("[cancelación]", e.message); }
}

export async function revisar() {
  const ahora = Date.now();
  for (const cita of await db.citasDesde(new Date(ahora).toISOString())) {
    if (cita.estado !== "confirmada") continue;
    // El aviso más cercano que ya toca y no se ha enviado (no mandamos dos juntos).
    const pendientes = AVISOS.filter((m) => new Date(cita.inicioUTC).getTime() - ahora <= m * 60000 && !cita.recordatorios[m]);
    if (!pendientes.length) continue;
    const m = Math.min(...pendientes);
    // Se aparta antes de enviar: si hay dos servidores encendidos (en un despliegue), solo uno lo manda.
    if (!(await db.apartarRecordatorio(cita.id, m))) continue;
    for (const otro of pendientes) if (otro !== m) await db.marcarRecordatorio(cita.id, otro, "omitido");
    await enviarRecordatorio(cita, m);
  }
}

// Cada revisión despierta la base, y en Neon gratis solo hay horas de cómputo para medio mes encendida.
// Cada 30 minutos y solo de día gasta cerca de la quinta parte, y nadie recibe avisos de madrugada.
const CADA_MS = 30 * 60 * 1000;
const DESDE = "06:00", HASTA = "22:00";
export function iniciar() {
  const tarea = () => {
    const { hora } = agenda.ahoraLocal();
    if (hora < DESDE || hora >= HASTA) return;
    revisar().catch((e) => console.error("[recordatorios]", e));
  };
  setInterval(tarea, CADA_MS);
  tarea();
  console.log(`[recordatorios] activos: ${AVISOS.map((m) => (m >= 60 ? `${m / 60} h` : `${m} min`)).join(" y ")} antes de cada cita`);
}
