// Revisa la clave del panel y frena a quien la quiera adivinar: así puede ser una clave fácil de recordar.
import crypto from "node:crypto";

const VENTANA = 15 * 60000, INTENTOS = 20;
const huella = (s) => crypto.createHash("sha256").update(String(s)).digest();
// El navegador manda la clave codificada para que sirva con acentos, eñes y espacios.
const decodificar = (s) => { try { return decodeURI(s); } catch { return s; } };
// Render pasa por Cloudflare, que escribe la dirección real en cf-connecting-ip.
const direccion = (req) => req.get("cf-connecting-ip") || (req.get("x-forwarded-for") || req.ip || "").split(",")[0].trim();

export function pedirClave(clave) {
  const correcta = clave ? huella(clave) : null, fallas = new Map();
  return (req, res, next) => {
    const quien = direccion(req), previas = fallas.get(quien);
    if (previas && previas.hasta < Date.now()) fallas.delete(quien);
    const claves = fallas.get(quien)?.claves;
    if (claves?.size >= INTENTOS) return res.status(429).json({ error: "Demasiados intentos. Espera 15 minutos y vuelve a probar." });
    const dada = req.get("x-clave");
    if (correcta && dada && [dada, decodificar(dada)].some((c) => crypto.timingSafeEqual(huella(c), correcta))) return next();
    // Solo cuentan claves distintas: un panel abierto con la clave anterior no bloquea a nadie.
    if (dada) {
      if (fallas.size > 5000) fallas.clear();
      if (claves) claves.add(huella(dada).toString("hex"));
      else fallas.set(quien, { hasta: Date.now() + VENTANA, claves: new Set([huella(dada).toString("hex")]) });
    }
    res.status(401).json({ error: "Clave incorrecta" });
  };
}
