// Decide por dónde se le escribe a cada paciente: WhatsApp de Meta, WhatsApp de Twilio o chat web.
import * as db from "./db.js";
import * as wa from "./whatsapp.js";
import * as twilio from "./twilio.js";

export function canalDe(telefono) {
  if (telefono.startsWith("sim-")) return "simulador";
  if (telefono.startsWith("web-")) return "web";
  return db.conversacion(telefono)?.canal === "twilio" ? "twilio" : "meta"; // el último que usó el paciente
}

export async function enviarTexto(telefono, texto) {
  const canal = canalDe(telefono);
  if (canal === "twilio") return twilio.enviarTexto(telefono, texto);
  if (canal === "meta") return wa.enviarTexto(telefono, texto);
  // Web y simulador: la página lee los mensajes guardados, no hay nada que enviar.
}
