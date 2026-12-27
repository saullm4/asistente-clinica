// Recordatorios por SMS con SMS Masivos (proveedor mexicano). El número de Twilio no sirve para esto:
// en México solo deja mandar códigos de verificación desde un número normal, y el SMS llega desde otro.
import { normalizarTelefono } from "./telefonos.js";

const CLAVE = (process.env.SMS_CLAVE || process.env.API_SMS || "").trim();
const URL_ENVIO = process.env.SMS_URL || "https://api.smsmasivos.com.mx/sms/send";
const PRUEBA = process.env.SMS_PRUEBA === "si"; // el proveedor contesta igual, pero no manda ni cobra
const MAXIMO = 160; // un SMS sin acentos; si se pasa, el proveedor lo rechaza

// Solo celulares de México, que es a donde llega el proveedor.
const diezDigitos = (telefono) => /^52(\d{10})$/.exec(normalizarTelefono(telefono))?.[1];
export const puedeMandarA = (telefono) => Boolean(CLAVE && !PRUEBA && diezDigitos(telefono));
export const configurado = Boolean(CLAVE);

// Un acento o una ñ bajan el límite de 160 a 70 letras, así que se quitan.
export const sinAcentos = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]/g, "").replace(/[\\^`{|}~[\]]/g, "").replace(/ +/g, " ").trim();

export async function enviar(telefono, texto) {
  const numero = diezDigitos(telefono);
  if (!numero) throw new Error("el SMS solo llega a celulares de México de 10 dígitos");
  const mensaje = sinAcentos(texto);
  if (mensaje.length > MAXIMO) throw new Error(`el SMS mide ${mensaje.length} letras y el máximo es ${MAXIMO}`);
  const r = await fetch(URL_ENVIO, {
    method: "POST",
    headers: { apikey: CLAVE, "content-type": "application/json" },
    body: JSON.stringify({ numbers: numero, country_code: "52", message: mensaje, ...(PRUEBA && { sandbox: 1 }) }),
    signal: AbortSignal.timeout(15000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.success !== true) throw new Error(d.code === "sms_07" ? "se acabó el saldo de SMS" : `SMS ${r.status}: ${d.code || ""} ${d.message || "sin respuesta clara del proveedor"}`);
  return { prueba: PRUEBA };
}
