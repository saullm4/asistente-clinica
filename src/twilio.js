// WhatsApp a través de Twilio (canal de respaldo, opcional).
// Se activa solo si existen TWILIO_ACCOUNT_SID y TWILIO_AUTH_TOKEN.
import crypto from "node:crypto";

const SID = process.env.TWILIO_ACCOUNT_SID?.trim();
const TOKEN = process.env.TWILIO_AUTH_TOKEN?.trim();
// Por defecto, el número compartido del sandbox de Twilio.
const DESDE = `whatsapp:+${(process.env.TWILIO_WHATSAPP_FROM || "+14155238886").replace(/\D/g, "")}`;
export const configurado = Boolean(SID && TOKEN);

const MAX = 1600; // límite de caracteres por mensaje en Twilio

export function partir(texto, max = MAX) {
  const partes = [];
  let resto = texto;
  while (resto.length > max) {
    let corte = Math.max(resto.lastIndexOf("\n", max), resto.lastIndexOf(" ", max));
    if (corte < max / 2) corte = max;
    partes.push(resto.slice(0, corte).trimEnd());
    resto = resto.slice(corte).trimStart();
  }
  if (resto) partes.push(resto);
  return partes;
}

export async function enviarTexto(para, texto) {
  if (!configurado) throw new Error("Twilio no está configurado.");
  for (const parte of partir(texto)) {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(`${SID}:${TOKEN}`).toString("base64") },
      body: new URLSearchParams({ From: DESDE, To: `whatsapp:+${para}`, Body: parte }),
    });
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      throw new Error(`Twilio ${r.status}: ${data.message || r.statusText}`);
    }
  }
}

// Verifica que el webhook de verdad venga de Twilio: HMAC-SHA1 de la URL + parámetros ordenados.
export function firmaValida(url, parametros, firma) {
  if (!configurado || !firma) return false;
  const datos = Object.keys(parametros).sort().reduce((s, k) => s + k + parametros[k], url);
  const a = crypto.createHmac("sha1", TOKEN).update(datos, "utf8").digest();
  const b = Buffer.from(firma, "base64");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function mensajeEntrante(p) {
  if (!p.MessageSid || !p.From?.startsWith("whatsapp:")) return null;
  return { id: p.MessageSid, de: p.From.replace(/\D/g, ""), nombre: p.ProfileName || null, texto: p.Body || null };
}
