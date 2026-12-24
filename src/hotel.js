// Demo de llamada del Nuevo Hotel Alameda: abre una sesión con su asistente de Cartesia para que el navegador hable con ella.
// Va aparte de la clínica y no toca su agenda; lo que pide el huésped se guarda en hotel-solicitudes.js. La página que la usa es public/hotel.html, que corta a los 5 minutos.
import express from "express";
import { rutasSolicitudes } from "./hotel-solicitudes.js";

const CLAVE = (process.env.CARTESIA_API_KEY || "").trim();
const AGENTE = process.env.HOTEL_AGENTE || "agent_iKAeAmgXkSemSAubiLfDS7";
const CARTESIA = process.env.CARTESIA_URL || "https://api.cartesia.ai";
const VERSION = "2026-08-14";

// La página es pública y cada llamada gasta créditos de voz: tope de llamadas al día.
const POR_DIA = Number(process.env.HOTEL_LLAMADAS_POR_DIA || 20);
let dia = "", total = 0;

export function crearHotel() {
  const rutas = express.Router();
  rutas.post("/llamada", async (_req, res) => {
    if (!CLAVE) return res.status(503).json({ error: "Falta conectar la voz: agrega CARTESIA_API_KEY en Render." });
    const hoy = new Date().toISOString().slice(0, 10);
    if (hoy !== dia) { dia = hoy; total = 0; }
    if (total >= POR_DIA) return res.status(429).json({ error: "Se terminaron las llamadas de prueba de hoy." });
    total++;
    try {
      const r = await fetch(`${CARTESIA}/v1/agents/websocket/${AGENTE}/sessions`, {
        method: "POST",
        headers: { "X-API-Key": CLAVE, "Cartesia-Version": VERSION, "content-type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) throw new Error(`Cartesia respondió ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const s = await r.json();
      const url = new URL(s.url);
      url.searchParams.set("cartesia_version", VERSION);
      url.searchParams.set("access_token", s.token);
      console.log(`[hotel] llamada ${s.call_id} · hoy ${total}`);
      res.set("Cache-Control", "no-store").json({ url: url.href });
    } catch (e) {
      total--; // no se abrió: no cuenta para el tope
      console.error("[hotel]", e.message);
      res.status(502).json({ error: "No se pudo conectar la llamada. Intenta otra vez en un momento." });
    }
  });
  rutas.use(rutasSolicitudes());
  return rutas;
}
