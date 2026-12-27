// Habla con Google Calendar usando una cuenta de servicio: un usuario robot al que la clínica le comparte su calendario.
import crypto from "node:crypto";

const ID = (process.env.GOOGLE_CALENDARIO_ID || "").trim();
const TEXTO = (process.env.GOOGLE_CLAVE || "").trim();
const PRUEBAS = process.env.GOOGLE_URL_PRUEBAS; // un Google de mentira, solo para npm test
const PERMISO = PRUEBAS ? `${PRUEBAS}/token` : "https://oauth2.googleapis.com/token";
const BASE = `${PRUEBAS || "https://www.googleapis.com"}/calendar/v3/calendars/${encodeURIComponent(ID)}/events`;
const ESPERA_MS = 8000;

// GOOGLE_CLAVE es el contenido completo del archivo .json que se baja de Google Cloud.
function leerClave() {
  try {
    const { client_email: correo, private_key: llave } = JSON.parse(TEXTO);
    if (correo && llave) return { correo, llave: crypto.createPrivateKey(llave) };
  } catch {}
  return null;
}
const clave = TEXTO ? leerClave() : null;

export const activado = Boolean(TEXTO || ID);
// Lo que falta para poder conectarse, o "" si ya está todo.
export const falta = !activado ? "" : !TEXTO ? "Falta GOOGLE_CLAVE en Render."
  : !clave ? "GOOGLE_CLAVE no es válida: pega el contenido completo del archivo .json, desde { hasta }."
  : !ID ? "Falta GOOGLE_CALENDARIO_ID en Render." : "";

class ErrorGoogle extends Error {
  constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}
// Los tropiezos comunes al conectar, dichos con lo que hay que hacer.
function explicar(estado, e) {
  const detalle = e?.error?.message || e?.error_description || "";
  if (/has not been used|is disabled|accessNotConfigured/i.test(JSON.stringify(e ?? ""))) return "Falta activar Google Calendar API en el proyecto de Google Cloud.";
  if (e?.error === "invalid_grant" || estado === 401) return "Google no aceptó la clave. Puede estar borrada: crea otra y cámbiala en GOOGLE_CLAVE.";
  if (estado === 404) return `Google no encuentra el calendario. Compártelo con ${clave.correo} y revisa GOOGLE_CALENDARIO_ID.`;
  if (estado === 403 && !/limit|quota/i.test(detalle)) return SIN_PERMISO;
  return `Google respondió ${estado}. ${detalle}`.trim();
}
const SIN_PERMISO = clave && `Falta permiso: comparte el calendario con ${clave.correo} y elige el permiso para hacer cambios en los eventos.`;

async function traer(url, opciones, ms) {
  const r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(ms) });
  const cuerpo = await r.json().catch(() => null);
  if (!r.ok) throw new ErrorGoogle(r.status, explicar(r.status, cuerpo));
  return cuerpo;
}

let permiso = null; // { token, vence }
async function token(ms) {
  if (permiso?.vence > Date.now()) return permiso.token;
  const seg = Math.floor(Date.now() / 1000), b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const datos = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: clave.correo, scope: "https://www.googleapis.com/auth/calendar.events", aud: "https://oauth2.googleapis.com/token", iat: seg, exp: seg + 3600 })}`;
  const assertion = `${datos}.${crypto.sign("RSA-SHA256", Buffer.from(datos), clave.llave).toString("base64url")}`;
  const r = await traer(PERMISO, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) }, ms);
  permiso = { token: r.access_token, vence: Date.now() + (r.expires_in - 120) * 1000 };
  return permiso.token;
}
async function pedir(metodo, ruta, cuerpo, ms = ESPERA_MS) {
  if (falta) throw new Error(falta);
  try {
    return await traer(BASE + ruta, {
      method: metodo, headers: { authorization: `Bearer ${await token(ms)}`, "content-type": "application/json" }, body: cuerpo && JSON.stringify(cuerpo),
    }, ms);
  } catch (e) {
    if (e.estado === 401) permiso = null;
    throw e instanceof ErrorGoogle ? e : new ErrorGoogle(0, "Google no responde.");
  }
}

const CAMPOS = "accessRole,nextPageToken,items(id,status,updated,summary,visibility,transparency,start,end,attendees(self,responseStatus),extendedProperties/private)";
// Todos los eventos entre dos momentos, también los borrados: así se sabe que alguien quitó una cita.
export async function eventosEntre(desde, hasta, ms) {
  const lista = [];
  let pagina = "";
  do {
    const r = await pedir("GET", `?${new URLSearchParams({ timeMin: desde, timeMax: hasta, singleEvents: "true", showDeleted: "true", maxResults: "2500", fields: CAMPOS, ...(pagina && { pageToken: pagina }) })}`, undefined, ms);
    if (!/^(owner|writer)/.test(r.accessRole)) throw new ErrorGoogle(403, SIN_PERMISO);
    lista.push(...(r.items || []));
    pagina = r.nextPageToken;
  } while (pagina);
  return lista;
}
export const leerEvento = (id) => pedir("GET", `/${id}`);
export const crearEvento = (evento) => pedir("POST", "", evento);
export const cambiarEvento = (id, cambios) => pedir("PATCH", `/${id}`, cambios);
export async function borrarEvento(id) {
  try { await pedir("DELETE", `/${id}`); } catch (e) { if (e.estado !== 404 && e.estado !== 410) throw e; } // ya no estaba
}
