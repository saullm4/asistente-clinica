// Demos públicas de automatsol365.com con Claude Haiku. No guardan nada: el navegador manda lo necesario en cada mensaje.
import Anthropic from "@anthropic-ai/sdk";
import express from "express";
import { NEGOCIOS } from "../sitio/negocios.js";
import { FRASES, temasDe, textoDe } from "../sitio/frases.js";
import { DIAS, hora12, aHora, deHora, enDias, fechaISO, deISO, diasEntre, libres, recursoLibre, sugerir } from "../sitio/horarios.js";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const MODELO = "claude-haiku-5-5";
const ORIGENES = new Set(["https://automatsol365.com", "https://www.automatsol365.com", "https://automatsol365.onrender.com", ...(process.env.DEMO_ORIGENES || "").split(",").filter(Boolean)]);

// Topes para que nadie se acabe el saldo: por visitante cada hora y en total cada día.
const POR_HORA = Number(process.env.DEMO_POR_HORA || 60);
const POR_DIA = Number(process.env.DEMO_POR_DIA || 2000);
let dia = "", total = 0, hora = 0, visitas = new Map();
function hayCupo(ip) {
  const ahora = new Date(), d = ahora.toISOString().slice(0, 10), h = Math.floor(ahora / 36e5);
  if (d !== dia) { dia = d; total = 0; }
  if (h !== hora) { hora = h; visitas = new Map(); }
  const n = visitas.get(ip) || 0;
  if (n >= POR_HORA || total >= POR_DIA) return false;
  visitas.set(ip, n + 1);
  total++;
  return true;
}

const calendario = (neg, hoy, dias) => Array.from({ length: dias }, (_, i) => {
  const d = enDias(hoy, i);
  return `${DIAS[d.getDay()]} ${fechaISO(d)}${i === 0 ? " (hoy, sin lugares)" : i === 1 ? " (mañana)" : ""}${d.getDay() === neg.cerrado ? " cerrado" : ""}`;
}).join("; ");

function instruccionesChat(clave, hoy) {
  const n = NEGOCIOS[clave];
  const servicios = n.servicios
    ? n.servicios.map((s) => `- ${s.nombre}: ${s.precio}, ${s.dura} min. Horas libres: ${libres(n, s.dura).map(aHora).join(" ")}`).join("\n")
    : `- Mesas de 1 a ${n.personas} personas, ${n.dura} min. Horas libres: ${libres(n, n.dura).map(aHora).join(" ")}`;
  return `Eres Sofía, la asistente virtual que atiende el WhatsApp de ${n.nombre}. Es una demostración con un negocio ficticio; atiende como si fuera real.

Lo que sabes del negocio:
${temasDe(clave).filter(([id]) => !/^precio\d$|^pedidos$/.test(id) && !(n.servicios && id === "precios")).map(([, f]) => `- ${textoDe(f)}`).join("\n")}

${n.servicios ? "Servicios" : "Reservaciones"} (las horas libres son las mismas todos los días que abre):
${servicios}

Días: ${calendario(n, hoy, 15)}

Cómo escribes:
- Español de México, cálida y natural, de una a tres líneas. Tutea, salvo que el cliente hable de usted.
- Contesta primero lo que preguntó. Haz una sola pregunta por mensaje, al final. Sin asteriscos ni listas.
- Horas como 5:30 p.m. y días como "el jueves" o "el jueves 24"; las fechas AAAA-MM-DD son solo para el campo fecha.
- Aunque haya muchas horas libres, menciona máximo tres, repartidas en el día. Ejemplo: "El jueves tengo 9:00 a.m., 2:00 p.m. o 5:30 p.m. ¿Cuál te acomoda?"
- No inventes. Si un dato no está arriba, di que lo confirma una persona del equipo.
- No des diagnósticos ni indicaciones médicas. Ante algo grave, recomienda acudir a urgencias o llamar al 911.
- Si te piden algo ajeno al negocio, dilo con amabilidad y regresa al tema.

Para agendar necesitas ${n.servicios ? "servicio" : "número de personas"}, día, hora libre y nombre. Cuando tengas los cuatro datos usa accion "agendar" y confirma en el mismo mensaje. Si ya hay algo agendado y lo cambia, usa "agendar" otra vez con los datos nuevos. Para cancelar usa "cancelar". Si pide una persona, o es un grupo mayor al permitido, usa "persona". En los demás casos, "ninguna".

Llena los campos con lo que ya sabes de toda la conversación; deja "" o 0 en lo que falte. En sugerencias pon de una a tres respuestas cortas que el cliente podría dar ahora, escritas como él las diría.`;
}

function instruccionesVoz(clave, hoy) {
  const n = NEGOCIOS[clave];
  return `Escuchas las llamadas de ${n.nombre} e interpretas lo que dice el cliente. No contestas: un sistema toca grabaciones según lo que tú marques. El texto viene de un reconocimiento de voz, así que puede traer errores; interpreta lo más probable según el momento de la llamada.

temas: ids de las grabaciones que contestan lo que preguntó, máximo dos. Vacío si no preguntó nada.
${temasDe(clave).map(([id, f]) => `- ${id}: ${textoDe(f)}`).join("\n")}
- no_se: pregunta algo del negocio que ninguna grabación contesta.
- otro_tema: habla de algo ajeno al negocio.

accion: agendar (quiere apartar un lugar), cambiar o cancelar (lo ya apartado), persona (quiere hablar con alguien), si, no, despedirse (ya terminó), ninguna.
Datos que dijo ahora, no los que ya estaban: servicio${n.servicios ? ` (${n.servicios.map((s) => s.nombre).join(", ")})` : " (siempre \"\")"}, personas, fecha AAAA-MM-DD, turno, hora HH:MM de 24 horas, nombre. Usa "" o 0 si no lo dijo. Preguntar por un precio u horario no es elegir servicio ni hora.
Abre de ${aHora(n.abre)} a ${aHora(n.cierra)}: "a las cinco" es 17:00. Si acepta una de las opciones ofrecidas, o dice que le da igual, pon esa hora.
Días: ${calendario(n, hoy, 9)}`;
}

const texto = { type: "string" };
const objeto = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const servicioDe = (n) => ({ type: "string", enum: ["", ...(n.servicios || []).map((s) => s.nombre)] });
const formas = Object.fromEntries(Object.entries(NEGOCIOS).map(([clave, n]) => {
  const datos = { servicio: servicioDe(n), personas: { type: "integer" }, fecha: texto, hora: texto, nombre: texto };
  return [clave, {
    chat: objeto({ respuesta: texto, accion: { type: "string", enum: ["ninguna", "agendar", "cancelar", "persona"] }, ...datos, sugerencias: { type: "array", items: texto } }),
    voz: objeto({
      temas: { type: "array", items: { type: "string", enum: [...temasDe(clave).map(([id]) => id), "no_se", "otro_tema"] } },
      accion: { type: "string", enum: ["ninguna", "agendar", "cambiar", "cancelar", "persona", "si", "no", "despedirse"] },
      ...datos, turno: { type: "string", enum: ["", "manana", "tarde", "noche"] },
    }),
  }];
}));

// Revisa en código lo que Haiku quiere agendar: nunca se aparta un día cerrado ni una hora ocupada.
function revisarCita(n, j, hoy) {
  const servicio = n.servicios?.find((s) => s.nombre === j.servicio), dura = servicio?.dura || n.dura;
  const fecha = deISO(j.fecha), inicio = deHora(j.hora);
  if (!j.nombre.trim() || (n.servicios ? !servicio : !(j.personas > 0))) return { falta: true };
  if (n.personas && j.personas > n.personas) return { error: `Para más de ${n.personas} personas te atiende alguien del equipo. ¿Te aparto mientras una mesa más chica?` };
  if (!fecha || inicio == null) return { falta: true };
  const en = diasEntre(hoy, fecha);
  if (en < 1 || en > 30 || fecha.getDay() === n.cerrado) return { error: "Ese día no tengo lugares disponibles. ¿Qué otro día te acomoda?" };
  const recurso = recursoLibre(n, inicio, dura);
  if (recurso < 0) {
    const ops = sugerir(n, dura, { cerca: inicio }).map(hora12);
    return { error: `A esa hora ya no tengo lugar ese día. ¿Te queda bien ${ops.slice(0, -1).join(", ")} o ${ops.at(-1)}?`, sugerencias: ops };
  }
  return { cita: { que: n.personas ? `Mesa para ${j.personas}` : servicio.nombre, fecha: j.fecha, inicio, dura, recurso, nombre: j.nombre.trim().slice(0, 40) } };
}

// Si a Haiku se le escapa una fecha AAAA-MM-DD en el mensaje, el cliente la lee como "24 de diciembre".
const sinFechaISO = (t) => t.replace(/\b\d{4}-(\d\d)-(\d\d)\b/g, (todo, mes, dia) => (MESES[mes - 1] ? `${+dia} de ${MESES[mes - 1]}` : todo));

export function crearDemo(cliente = new Anthropic()) {
  async function pedir(tipo, clave, hoy, messages, tope) {
    const r = await cliente.messages.create({
      model: MODELO,
      max_tokens: tope,
      thinking: { type: "disabled" }, // respuestas cortas: sin razonamiento contesta antes y gasta menos
      output_config: { effort: "low", format: { type: "json_schema", schema: formas[clave][tipo] } },
      system: [{ type: "text", text: tipo === "voz" ? instruccionesVoz(clave, hoy) : instruccionesChat(clave, hoy), cache_control: { type: "ephemeral" } }],
      messages,
    }, { timeout: 12000, maxRetries: 1 });
    const u = r.usage;
    console.log(`[demo ${tipo}] ${clave} · tokens entrada ${u.input_tokens} (caché ${u.cache_read_input_tokens ?? 0}) salida ${u.output_tokens} · hoy ${total}`);
    if (r.stop_reason !== "end_turn") throw new Error(`Haiku terminó con ${r.stop_reason}`);
    return JSON.parse(r.content.find((b) => b.type === "text").text);
  }

  const rutas = express.Router();
  rutas.use((req, res, next) => {
    const origen = req.get("origin");
    if (!ORIGENES.has(origen)) return res.sendStatus(403);
    res.set({ "Access-Control-Allow-Origin": origen, Vary: "Origin", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST", "Access-Control-Max-Age": "86400" });
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  const atender = (tipo, tarea) => rutas.post(`/${tipo}`, async (req, res) => {
    const b = req.body || {}, hoy = deISO(b.hoy);
    // El día lo pone el navegador del visitante; solo se acepta si es la fecha de hoy en algún huso horario.
    if (typeof b.negocio !== "string" || !Object.hasOwn(NEGOCIOS, b.negocio) || !hoy || Math.abs(diasEntre(new Date(), hoy)) > 1) return res.status(400).json({ error: "Datos incompletos" });
    const mensajes = tarea.leer(b);
    if (!mensajes) return res.status(400).json({ error: "Datos incompletos" });
    if (!hayCupo((req.get("x-forwarded-for") || req.ip).split(",")[0].trim())) return res.status(429).json({ error: "Límite de la demo" });
    try {
      const j = await pedir(tipo, b.negocio, hoy, mensajes, tarea.tope);
      res.json(tarea.salir ? tarea.salir(j, NEGOCIOS[b.negocio], hoy) : j);
    } catch (e) {
      console.error(`[demo ${tipo}]`, e.message);
      res.status(502).json({ error: "La IA no respondió" });
    }
  });

  atender("chat", {
    tope: 500,
    leer: ({ mensajes }) => {
      if (!Array.isArray(mensajes)) return null;
      const l = mensajes.slice(-10).filter((m) => typeof m?.texto === "string" && m.texto.trim())
        .map((m) => ({ role: m.de === "cliente" ? "user" : "assistant", content: m.texto.slice(0, 300) }));
      while (l[0]?.role === "assistant") l.shift();
      return l.at(-1)?.role === "user" ? l : null;
    },
    salir: (j, n, hoy) => {
      j.respuesta = sinFechaISO(j.respuesta);
      const sugerencias = j.sugerencias.map(sinFechaISO).slice(0, 3).map((s) => s.slice(0, 40));
      if (j.accion !== "agendar") return { texto: j.respuesta, accion: j.accion, sugerencias };
      const r = revisarCita(n, j, hoy);
      if (r.falta) return { texto: /[¿?]/.test(j.respuesta) ? j.respuesta : "Me falta un dato para apartarlo. ¿Me confirmas día, hora y nombre?", accion: "ninguna", sugerencias };
      if (r.error) return { texto: r.error, accion: "ninguna", sugerencias: r.sugerencias || [] };
      return { texto: j.respuesta, accion: "agendar", cita: r.cita, sugerencias };
    },
  });

  atender("voz", {
    tope: 250,
    leer: ({ negocio, texto: dicho, estado, sofia }) => {
      if (typeof dicho !== "string" || !dicho.trim()) return null;
      const e = estado && typeof estado === "object" ? JSON.stringify(estado).slice(0, 400) : "{}";
      const frase = typeof sofia === "string" ? textoDe(FRASES[negocio][sofia] || FRASES.comun[sofia] || "") : "";
      return [{ role: "user", content: `Llamada: ${e}\n${frase ? `Sofía acaba de decir: ${frase}\n` : ""}Cliente: ${dicho.slice(0, 300)}` }];
    },
  });

  return rutas;
}
