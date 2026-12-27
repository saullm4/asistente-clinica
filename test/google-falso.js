// Un Google Calendar de mentira, con lo que usa el bot: permiso, leer, crear, cambiar y borrar eventos.
import crypto from "node:crypto";
import http from "node:http";

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
export const CLAVE_GOOGLE = JSON.stringify({ type: "service_account", client_email: "sofia@prueba.iam.gserviceaccount.com", private_key: privateKey }, null, 2);
export const CALENDARIO = "clinica@group.calendar.google.com";

export async function encenderGoogle() {
  const g = { eventos: new Map(), permiso: "writer", falla: 0, tarda: false, pedidos: [] };
  let n = 0;
  const tocar = (e) => { e.updated = new Date(Date.now() + ++n).toISOString(); g.eventos.set(e.id, e); return e; };
  // Como el doctor: anota, mueve o borra desde su calendario.
  g.anotar = (inicio, minutos, extra = {}) => tocar({
    id: `doctor${++n}`, status: "confirmed", summary: "Junta", start: { dateTime: inicio }, end: { dateTime: new Date(Date.parse(inicio) + minutos * 60000).toISOString() }, ...extra,
  });
  g.cambiar = (id, cambios) => tocar({ ...g.eventos.get(id), ...cambios });
  g.vivos = () => [...g.eventos.values()].filter((e) => e.status !== "cancelled" && e.id.startsWith("cita"));

  const servidor = http.createServer(async (req, res) => {
    let texto = "";
    for await (const x of req) texto += x;
    const dar = (estado, cuerpo) => { res.writeHead(estado, { "content-type": "application/json" }); res.end(cuerpo ? JSON.stringify(cuerpo) : ""); };
    const error = (estado, message) => dar(estado, { error: { code: estado, message } });
    while (g.tarda) await new Promise((r) => setTimeout(r, 20));
    if (g.falla) return error(g.falla, "falla de prueba");
    if (req.url === "/token") {
      const [a, b, firma] = new URLSearchParams(texto).get("assertion").split(".");
      const bien = crypto.verify("RSA-SHA256", Buffer.from(`${a}.${b}`), publicKey, Buffer.from(firma, "base64url"));
      return bien ? dar(200, { access_token: "permiso", expires_in: 3600 }) : dar(400, { error: "invalid_grant" });
    }
    if (req.headers.authorization !== "Bearer permiso") return error(401, "sin permiso");
    const url = new URL(req.url, "http://x"), partes = url.pathname.split("/"), id = partes[6];
    if (decodeURIComponent(partes[4]) !== CALENDARIO || g.permiso === "none") return error(404, "Not Found");
    if (g.permiso === "reader" && req.method !== "GET") return error(403, "You need to have writer access to this calendar.");
    g.pedidos.push(`${req.method} ${id ?? ""}`);
    const cuerpo = texto ? JSON.parse(texto) : null, e = g.eventos.get(id);
    if (!id && req.method === "GET") {
      const [desde, hasta] = ["timeMin", "timeMax"].map((k) => Date.parse(url.searchParams.get(k)));
      const cuando = (x) => Date.parse(x.dateTime ?? x.date);
      const todos = [...g.eventos.values()].filter((x) => cuando(x.end) > desde && cuando(x.start) < hasta);
      const i = Number(url.searchParams.get("pageToken") || 0); // páginas de 3, para probar que se leen todas
      return dar(200, { accessRole: g.permiso, items: todos.slice(i, i + 3), ...(todos.length > i + 3 && { nextPageToken: String(i + 3) }) });
    }
    if (req.method === "POST") return g.eventos.has(cuerpo.id) ? error(409, "The requested identifier already exists.") : dar(200, tocar(cuerpo));
    if (!e) return error(404, "Not Found");
    if (req.method === "GET") return dar(200, e);
    if (req.method === "DELETE") { if (e.status === "cancelled") return error(410, "Resource has been deleted"); tocar({ ...e, status: "cancelled" }); return dar(204); }
    const nuevo = { ...e, ...cuerpo };
    for (const k of ["start", "end"]) nuevo[k] = Object.fromEntries(Object.entries({ ...e[k], ...cuerpo[k] }).filter(([, v]) => v !== null));
    dar(200, tocar(nuevo));
  });
  await new Promise((r) => servidor.listen(0, r));
  g.env = { GOOGLE_CLAVE: CLAVE_GOOGLE, GOOGLE_CALENDARIO_ID: CALENDARIO, GOOGLE_URL_PRUEBAS: `http://localhost:${servidor.address().port}`, GOOGLE_CADA_MS: "150" };
  g.apagar = () => { servidor.closeAllConnections(); servidor.close(); };
  return g;
}
