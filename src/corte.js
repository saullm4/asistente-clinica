// Corta las llamadas por teléfono a los 6 minutos. Cartesia no limita las llamadas entrantes, pero avisa antes de contestar
// (webhook previo, call_initiation) con el identificador de Twilio, y a Twilio sí se le puede pedir un límite.
// El mismo webhook recibe el aviso de que la llamada terminó (call_ended), que se guarda para el reporte (registro.js).
// Sirve para cualquier asistente de Cartesia con número de Twilio; solo hay que ponerle este webhook.
import crypto from "node:crypto";
import express from "express";
import * as db from "./db.js";
import { registrarLlamada } from "./registro.js";
import { normalizarTelefono } from "./telefonos.js";

const SECRETO = (process.env.CARTESIA_WEBHOOK_SECRETO || "").trim();
const CUENTA = (process.env.TWILIO_ACCOUNT_SID || "").trim();
const LLAVE = (process.env.TWILIO_API_KEY || "").trim();
const LLAVE_SECRETA = (process.env.TWILIO_API_SECRET || "").trim();
const AUTORIZACION = `Basic ${Buffer.from(`${LLAVE}:${LLAVE_SECRETA}`).toString("base64")}`;
const TWILIO = process.env.TWILIO_URL || "https://api.twilio.com";
const TOPE = Number(process.env.LLAMADA_TOPE_SEGUNDOS) || 360;
// Mientras la llamada apenas timbra, Twilio puede rechazar el cambio: se insiste un poco después.
const INTENTOS = (process.env.CORTE_INTENTOS_MS || "0,3000,10000").split(",").map(Number);

// Firma de Standard Webhooks: prueba que el aviso viene de Cartesia y es reciente.
function firmaValida(req) {
  const id = req.get("webhook-id"), hora = req.get("webhook-timestamp"), firmas = req.get("webhook-signature");
  if (!SECRETO || !id || !firmas || !req.rawBody || !(Math.abs(Date.now() / 1000 - Number(hora)) < 300)) return false;
  const buena = crypto.createHmac("sha256", Buffer.from(SECRETO.replace(/^whsec_/, ""), "base64")).update(`${id}.${hora}.`).update(req.rawBody).digest();
  return firmas.split(" ").some((f) => {
    const [version, valor] = f.split(",");
    const dicha = Buffer.from(valor || "", "base64");
    return version === "v1" && dicha.length === buena.length && crypto.timingSafeEqual(dicha, buena);
  });
}

async function pedirATwilio(llamada, cambio) {
  const r = await fetch(`${TWILIO}/2010-04-01/Accounts/${CUENTA}/Calls/${llamada}.json`, {
    method: "POST",
    headers: { authorization: AUTORIZACION },
    body: new URLSearchParams(cambio),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Twilio respondió ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// Consulta o cambia algo de la cuenta de Twilio (llamadas, números).
export async function cuentaTwilio(ruta, cambio) {
  const r = await fetch(`${TWILIO}/2010-04-01/Accounts/${CUENTA}/${ruta}`, {
    ...(cambio && { method: "POST", body: new URLSearchParams(cambio) }),
    headers: { authorization: AUTORIZACION },
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error(`Twilio respondió ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

// Al encender se prueban las claves de Twilio, para no enterarse en plena llamada de que están mal. En el registro nunca sale su valor.
const tipoDe = (v) => (/^AC[0-9a-f]{32}$/.test(v) ? "un Account SID (AC)" : /^SK[0-9a-f]{32}$/.test(v) ? "el SID de una API key (SK)" : `otra cosa, de ${v.length} caracteres`);
export async function revisarTwilio() {
  const faltan = Object.entries({ TWILIO_ACCOUNT_SID: CUENTA, TWILIO_API_KEY: LLAVE, TWILIO_API_SECRET: LLAVE_SECRETA }).filter(([, v]) => !v).map(([k]) => k);
  if (faltan.length) return console.log(`[corte] apagado: falta ${faltan.join(", ")}`);
  if (!CUENTA.startsWith("AC") || !LLAVE.startsWith("SK") || /^(AC|SK)[0-9a-f]{32}$/.test(LLAVE_SECRETA) || CUENTA.length !== 34 || LLAVE.length !== 34)
    console.error(`[corte] claves de Twilio cruzadas o incompletas: TWILIO_ACCOUNT_SID tiene ${tipoDe(CUENTA)}; TWILIO_API_KEY, ${tipoDe(LLAVE)}; TWILIO_API_SECRET, ${tipoDe(LLAVE_SECRETA)}`);
  try {
    const r = await fetch(`${TWILIO}/2010-04-01/Accounts/${CUENTA}/Calls.json?PageSize=1`, { headers: { authorization: AUTORIZACION }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${r.status} ${(await r.json().catch(() => ({}))).message || ""}`);
    console.log("[corte] Twilio aceptó las claves");
  } catch (e) { console.error(`[corte] Twilio no aceptó las claves: ${e.message}`); }
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export async function limitar(llamada) {
  const inicio = Date.now();
  for (const pausa of INTENTOS) {
    await esperar(pausa);
    try {
      await pedirATwilio(llamada, { TimeLimit: TOPE });
      return console.log(`[corte] ${llamada} termina a los ${TOPE} s`);
    } catch (e) { console.error(`[corte] ${llamada}: ${e.message}`); }
  }
  // Respaldo: si Twilio no aceptó el límite, el bot cuelga la llamada cuando se cumple el tiempo.
  await esperar(Math.max(0, inicio + TOPE * 1000 - Date.now()));
  await pedirATwilio(llamada, { Status: "completed" });
  console.log(`[corte] ${llamada} colgada por el bot`);
}

// Cartesia espera 5 segundos como máximo: si la base tarda o falla, la llamada entra. Es peor dejar fuera a un paciente.
async function bloqueada({ type, data } = {}) {
  const desde = type === "call_initiation" && normalizarTelefono(data?.telephony_params?.from);
  if (!desde) return false;
  try { return await Promise.race([db.estaBloqueado(desde), esperar(2000).then(() => false)]); } catch (e) {
    console.error("[bloqueo]", e.message);
    return false;
  }
}

export function crearCorte() {
  const rutas = express.Router();
  rutas.post("/", async (req, res) => {
    if (!firmaValida(req)) return res.sendStatus(401);
    if (req.body?.type === "call_ended") {
      let pendiente;
      try { pendiente = await registrarLlamada(req.body.data); } catch (e) {
        console.error("[registro]", e.message);
        return res.sendStatus(500); // Cartesia lo vuelve a mandar
      }
      res.json({ ok: true });
      return pendiente?.().catch((e) => console.error(`[registro] sin clasificar: ${e.message}`));
    }
    // Sin una respuesta buena, Cartesia no pasa la llamada a la asistente: así se rechaza un número bloqueado.
    if (await bloqueada(req.body)) {
      console.log("[bloqueo] llamada rechazada");
      return res.sendStatus(403);
    }
    // Cartesia espera la respuesta para contestar: primero se responde y luego se habla con Twilio. Un fallo aquí nunca tumba la llamada.
    res.json({ dynamic_variables: {} });
    const { type, data } = req.body || {}, llamada = data?.telephony_params?.call_sid;
    if (type !== "call_initiation" || !/^CA[0-9a-f]{32}$/i.test(llamada || "")) return;
    if (!CUENTA || !LLAVE || !LLAVE_SECRETA) return console.error("[corte] faltan las credenciales de Twilio: la llamada no tiene límite");
    limitar(llamada).catch((e) => console.error(`[corte] ${llamada} sin límite: ${e.message}`));
  });
  return rutas;
}
