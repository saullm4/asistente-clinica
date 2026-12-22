// Render gratis duerme el servidor tras 15 min sin visitas y tarda unos 15 s en despertar: demasiado para una llamada.
// Se visita a sí mismo por su dirección pública para no dormirse. /salud no toca la base de datos, que tiene su propio tope de horas.
// Ojo: así gasta hasta 744 de las 750 horas gratis del mes, que comparten todos los servicios web de la cuenta.
const CADA_MS = Number(process.env.DESPIERTO_CADA_MS) || 10 * 60 * 1000;

export function iniciar() {
  const base = process.env.RENDER_EXTERNAL_URL; // Render la pone sola
  if (!base || process.env.MANTENER_DESPIERTO === "no") return;
  setInterval(() => {
    fetch(new URL("/salud", base), { signal: AbortSignal.timeout(30000) })
      .then((r) => { if (!r.ok) console.error(`[despierto] /salud respondió ${r.status}`); return r.arrayBuffer(); })
      .catch((e) => console.error("[despierto]", e.message));
  }, CADA_MS);
  console.log("[despierto] visita propia cada 10 min para que Render no duerma el servidor");
}
