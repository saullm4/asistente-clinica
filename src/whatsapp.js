// Envío de mensajes por WhatsApp Cloud API (Meta).
import crypto from "node:crypto";

const VERSION = process.env.WA_API_VERSION || "v23.0";
const TOKEN = process.env.WA_TOKEN;
const PHONE_ID = process.env.WA_PHONE_NUMBER_ID;
export const configurado = Boolean(TOKEN && PHONE_ID);

async function llamar(cuerpo) {
  if (!configurado) {
    console.log("[whatsapp] (sin configurar, no se envía)", JSON.stringify(cuerpo));
    return { simulado: true };
  }
  const r = await fetch(`https://graph.facebook.com/${VERSION}/${PHONE_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...cuerpo }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data?.error?.message || r.statusText;
    throw new Error(`WhatsApp ${r.status}: ${msg}`);
  }
  return data;
}

// México: WhatsApp manda los números como 521XXXXXXXXXX, pero para enviar hay que usar
// 52XXXXXXXXXX (sin el 1). Si no, Meta responde "número no permitido" (error 131030).
// Argentina tiene el mismo caso con 549.
export function normalizarNumero(n) {
  const d = String(n).replace(/\D/g, "");
  if (d.startsWith("521") && d.length === 13) return "52" + d.slice(3);
  if (d.startsWith("549") && d.length === 13) return "54" + d.slice(3);
  return d;
}

// WhatsApp usa *negritas* igual que nuestro texto, así que se manda tal cual.
export function enviarTexto(para, texto) {
  return llamar({ recipient_type: "individual", to: normalizarNumero(para), type: "text", text: { preview_url: false, body: texto.slice(0, 4096) } });
}

// Plantilla aprobada por Meta (obligatoria para escribirle a alguien que no ha escrito en 24 h).
export function enviarPlantilla(para, nombre, idioma, parametros = []) {
  return llamar({
    to: normalizarNumero(para),
    type: "template",
    template: {
      name: nombre,
      language: { code: idioma },
      ...(parametros.length
        ? { components: [{ type: "body", parameters: parametros.map((t) => ({ type: "text", text: String(t) })) }] }
        : {}),
    },
  });
}

// Palomitas azules + "escribiendo..." mientras la IA piensa.
export async function marcarLeidoYEscribiendo(messageId) {
  if (!configurado) return;
  try {
    await llamar({ status: "read", message_id: messageId, typing_indicator: { type: "text" } });
  } catch (e) {
    console.warn("[whatsapp] no se pudo marcar como leído:", e.message);
  }
}

// Verifica que el webhook de verdad venga de Meta (si configuraste WA_APP_SECRET).
export function firmaValida(rawBody, firma) {
  const secreto = process.env.WA_APP_SECRET;
  if (!secreto) return true;
  if (!firma || !rawBody) return false;
  const esperado = "sha256=" + crypto.createHmac("sha256", secreto).update(rawBody).digest("hex");
  const a = Buffer.from(esperado);
  const b = Buffer.from(firma);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Extrae los mensajes entrantes del payload del webhook.
export function mensajesEntrantes(payload) {
  const out = [];
  for (const entry of payload?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const contactos = Object.fromEntries((v.contacts ?? []).map((ct) => [ct.wa_id, ct.profile?.name]));
      for (const m of v.messages ?? []) {
        let texto = null;
        if (m.type === "text") texto = m.text?.body;
        else if (m.type === "button") texto = m.button?.text;
        else if (m.type === "interactive") texto = m.interactive?.button_reply?.title || m.interactive?.list_reply?.title;
        out.push({ id: m.id, de: m.from, nombre: contactos[m.from] ?? null, tipo: m.type, texto });
      }
    }
  }
  return out;
}
