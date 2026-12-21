// Páginas públicas de la clínica: chat para pacientes (/chat) y cartel con QR (/qr).
import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";
import { clinica } from "./agenda.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const hex = (v, def) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : def);

// Dirección pública del servidor. Render la da en RENDER_EXTERNAL_URL.
export function urlPublica(req) {
  const fija = process.env.URL_PUBLICA || process.env.RENDER_EXTERNAL_URL;
  if (fija) return fija.replace(/\/+$/, "");
  return `${req.get("x-forwarded-proto") || req.protocol}://${req.get("host")}`;
}

function pagina(archivo, extra = {}) {
  const datos = {
    NOMBRE: clinica.nombre,
    ASISTENTE: clinica.asistente,
    INICIAL: clinica.nombre.replace(/^cl[ií]nica\s+/i, "")[0],
    DIRECCION: clinica.direccion,
    TELEFONO: clinica.telefono_humano,
    TEL_LINK: String(clinica.telefono_humano).replace(/[^\d+]/g, ""),
    COLOR: hex(clinica.marca?.color, "#0f766e"),
    COLOR_TEXTO: hex(clinica.marca?.color_texto, "#ffffff"),
    ...extra,
  };
  const html = fs.readFileSync(path.resolve("vistas", archivo), "utf8");
  return html.replace(/\{\{(\w+)\}\}/g, (_, k) => (k === "QR" ? datos.QR : esc(datos[k])));
}

export function montar(app) {
  app.get("/chat", (req, res) => res.send(pagina("chat.html", { URL: `${urlPublica(req)}/chat` })));
  app.get("/qr", async (req, res) => {
    const url = `${urlPublica(req)}/chat`;
    const QR = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    res.send(pagina("qr.html", { QR, URL: url, URL_CORTA: url.replace(/^https?:\/\//, "") }));
  });
}
