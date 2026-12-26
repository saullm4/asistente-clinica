// Enciende el servidor de verdad para las pruebas, sin claves de IA ni de WhatsApp.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export const CLAVE = "clave-de-prueba";
const HUELLA = crypto.createHash("sha256").update(CLAVE).digest("hex");
// Cada archivo de pruebas corre en su propio proceso: el sistema da un puerto libre para que no choquen.
const puertoLibre = () => new Promise((listo) => { const n = net.createServer().listen(0, () => { const { port } = n.address(); n.close(() => listo(port)); }); });

export async function encender({ dir = fs.mkdtempSync(path.join(os.tmpdir(), "citas-")), ...extra } = {}) {
  const p = await puertoLibre();
  const env = { ...process.env, DATABASE_URL: "", WA_TOKEN: "", ANTHROPIC_API_KEY: "prueba", PANEL_CLAVE: "panel", LLAMADAS_CLAVE_SHA256: HUELLA, DATA_DIR: dir, PORT: String(p), ...extra };
  const proceso = spawn(process.execPath, ["src/server.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
  let salida = "";
  await new Promise((listo, falla) => {
    proceso.stdout.on("data", (d) => { salida += d; if (salida.includes("escuchando")) listo(); });
    proceso.stderr.on("data", (d) => { salida += d; });
    proceso.once("exit", () => falla(new Error(salida)));
  });
  const pedir = async (ruta, cuerpo, cabeceras = {}) => {
    const r = await fetch(`http://localhost:${p}${ruta}`, { method: cuerpo ? "POST" : "GET", headers: { "content-type": "application/json", ...cabeceras }, body: cuerpo && JSON.stringify(cuerpo) });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return {
    dir, pedir, url: `http://localhost:${p}`, salida: () => salida,
    llamada: async (ruta, cuerpo) => (await pedir(`/api/llamadas/${ruta}`, cuerpo, { "x-clave-llamadas": CLAVE })).json,
    panel: async () => (await pedir("/api/panel/estado", null, { "x-clave": "panel" })).json,
    // Apagón de golpe, como cuando el servidor se cae.
    apagar: () => new Promise((r) => { proceso.removeAllListeners("exit"); proceso.once("exit", r); proceso.kill("SIGKILL"); }),
  };
}
