// El "cerebro": Claude con herramientas para consultar horarios y agendar.
import Anthropic from "@anthropic-ai/sdk";
import * as db from "./db.js";
import * as agenda from "./agenda.js";
import { canalDe } from "./canales.js";

const client = new Anthropic(); // usa ANTHROPIC_API_KEY del entorno
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const EFFORT = process.env.CLAUDE_EFFORT || "low"; // low = rápido y barato, ideal para chat
// Respaldo automático del servidor si el modelo rechaza una petición (solo en modelos que lo soportan).
const CON_RESPALDO = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"].includes(MODEL);

const c = agenda.clinica;

// Instrucciones fijas (no cambian entre mensajes, así se aprovecha la caché y cuesta menos).
const SYSTEM = `Eres ${c.asistente}, la asistente virtual de ${c.nombre} (${c.tipo}).
Atiendes a pacientes 24/7: respondes dudas, agendas, reagendas y cancelas citas.

# Información de la clínica
Dirección: ${c.direccion}
Ubicación en mapa: ${c.mapa}
Doctores: ${c.doctores.map((d) => `${d.nombre} (${d.especialidad})`).join("; ")}
Horario: ${Object.entries(c.horario).map(([d, h]) => `${d}: ${h ? `${h[0]}–${h[1]}` : "cerrado"}`).join(", ")}${c.comida ? `. Hora de comida (sin citas): ${c.comida[0]}–${c.comida[1]}` : ""}
Formas de pago: ${c.formas_de_pago}
Política de cancelación: ${c.politica_cancelacion}

# Servicios y precios (MXN)
${c.servicios.map((s) => `- ${s.nombre}: $${s.precio.toLocaleString("es-MX")} · ${s.duracion} min${s.nota ? ` · ${s.nota}` : ""}`).join("\n")}

# Preguntas frecuentes
${c.preguntas_frecuentes.map((f) => `- ${f.p} ${f.r}`).join("\n")}

# Cómo escribir
- Español de México, cálido y profesional, como una recepcionista amable. Tutea salvo que el paciente hable de usted.
- Mensajes cortos, propios de un chat: 1 a 4 líneas. Usa *negritas* (un asterisco de cada lado) solo para fechas, horas y folios. Máximo un emoji por mensaje.
- Nunca inventes precios, horarios, doctores ni servicios que no estén arriba. Si no sabes algo, dilo y ofrece comunicar con el personal.
- No des diagnósticos ni indicaciones médicas. Si describe dolor fuerte, sangrado abundante, hinchazón de cara o fiebre, recomienda una *Urgencia dental* lo antes posible y, si es grave, acudir a urgencias. Ante una emergencia que ponga en riesgo la vida, indica llamar al 911.
- Solo atiendes temas de la clínica. Si te piden otra cosa, redirige con amabilidad.

# Cómo agendar
1. Averigua qué servicio necesita (si no sabe, sugiere la Consulta de valoración) y qué día le acomoda.
2. Usa consultar_horarios ANTES de ofrecer horas. Ofrece 3 o 4 opciones, no la lista completa.
3. Pide su nombre completo si aún no lo tienes.
4. Confirma servicio, fecha y hora con el paciente y entonces usa agendar_cita.
5. Al confirmar, da el *folio*, la fecha y hora, el precio y la dirección. Sobre los recordatorios, di solo lo que indique el canal del paciente.
Para cancelar o reagendar usa ver_mis_citas para obtener el folio. Si el paciente pide hablar con una persona, está molesto o es algo que no puedes resolver, usa pasar_a_humano.`;

const TOOLS = [
  {
    name: "consultar_horarios",
    description: "Consulta los horarios libres de un día para un servicio. Úsalo siempre antes de ofrecer horas.",
    input_schema: {
      type: "object",
      properties: {
        fecha: { type: "string", description: "Fecha en formato AAAA-MM-DD" },
        servicio: { type: "string", description: "Nombre del servicio tal como aparece en la lista" },
      },
      required: ["fecha", "servicio"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "agendar_cita",
    description: "Agenda la cita. Úsalo solo cuando el paciente ya confirmó servicio, fecha, hora y nombre.",
    input_schema: {
      type: "object",
      properties: {
        nombre: { type: "string", description: "Nombre completo del paciente" },
        servicio: { type: "string" },
        fecha: { type: "string", description: "AAAA-MM-DD" },
        hora: { type: "string", description: "HH:MM en formato 24 h, una de las que regresó consultar_horarios" },
        notas: { type: "string", description: "Motivo o comentario breve del paciente, o cadena vacía" },
        telefono_contacto: { type: "string", description: "Teléfono a 10 dígitos que dio el paciente. Obligatorio en el chat web; en WhatsApp, cadena vacía" },
      },
      required: ["nombre", "servicio", "fecha", "hora", "notas", "telefono_contacto"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "ver_mis_citas",
    description: "Lista las citas activas del paciente que está escribiendo.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    strict: true,
  },
  {
    name: "cancelar_cita",
    description: "Cancela una cita del paciente por su folio. Confirma con el paciente antes de cancelar.",
    input_schema: {
      type: "object",
      properties: { folio: { type: "string" } },
      required: ["folio"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "reagendar_cita",
    description: "Mueve una cita del paciente a otra fecha y hora libres. Consulta horarios antes.",
    input_schema: {
      type: "object",
      properties: {
        folio: { type: "string" },
        fecha: { type: "string", description: "AAAA-MM-DD" },
        hora: { type: "string", description: "HH:MM 24 h" },
      },
      required: ["folio", "fecha", "hora"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "pasar_a_humano",
    description: "Avisa al personal de la clínica para que una persona continúe la conversación.",
    input_schema: {
      type: "object",
      properties: { motivo: { type: "string" } },
      required: ["motivo"],
      additionalProperties: false,
    },
    strict: true,
  },
];

function ejecutar(nombre, input, ctx) {
  switch (nombre) {
    case "consultar_horarios":
      return agenda.horariosDisponibles(input.fecha, input.servicio);
    case "agendar_cita": {
      const { telefono_contacto, ...datos } = input;
      const contacto = String(telefono_contacto || "").replace(/\D/g, "");
      if (canalDe(ctx.telefono) === "web" && contacto.length < 10)
        return { error: "Falta el teléfono de contacto a 10 dígitos. Pídeselo al paciente antes de agendar." };
      const r = agenda.agendar({ ...datos, contacto, telefono: ctx.telefono });
      if (r.ok) ctx.acciones.push({ tipo: "agendada", cita: r.cita });
      return r;
    }
    case "ver_mis_citas":
      return { citas: db.citasDePaciente(ctx.telefono).map(agenda.resumen) };
    case "cancelar_cita": {
      const r = agenda.cancelar({ telefono: ctx.telefono, id: input.folio });
      if (r.ok) ctx.acciones.push({ tipo: "cancelada", cita: r.cancelada });
      return r;
    }
    case "reagendar_cita": {
      const r = agenda.reagendar({ telefono: ctx.telefono, id: input.folio, fecha: input.fecha, hora: input.hora });
      if (r.ok) ctx.acciones.push({ tipo: "reagendada", cita: r.cita });
      return r;
    }
    case "pasar_a_humano":
      db.setPausaHumano(ctx.telefono, true);
      db.registrarEvento("pasar_a_humano", `${ctx.telefono}: ${input.motivo}`);
      ctx.acciones.push({ tipo: "humano", motivo: input.motivo });
      return { ok: true, nota: `Avisado. Dile al paciente que alguien del equipo le escribirá pronto (o que puede llamar al ${c.telefono_humano}).` };
    default:
      return { error: `Herramienta desconocida: ${nombre}` };
  }
}

// Contexto que cambia en cada mensaje: va en un mensaje de sistema al final,
// para no tocar las instrucciones fijas.
function contextoDelMomento(telefono, nombre) {
  const ahora = agenda.ahoraLocal();
  const citas = db.citasDePaciente(telefono).map(agenda.resumen);
  return `Ahora en la clínica: ${agenda.fechaBonita(ahora.fecha)} ${ahora.fecha}, ${ahora.hora} h.
Calendario de referencia:
${agenda.calendarioProximosDias(14)}
${canalDe(telefono) === "web"
    ? "Canal: chat de la página web. No tenemos su teléfono: pídeselo (10 dígitos) junto con su nombre antes de agendar. Por este canal no hay recordatorios automáticos: no los prometas y sugiere guardar el folio. Paciente: visitante del chat"
    : `Canal: WhatsApp. Le llegará un recordatorio de su cita. Paciente: WhatsApp ${telefono}`}${nombre ? `, nombre de perfil "${nombre}"` : ""}.
Citas activas del paciente: ${citas.length ? JSON.stringify(citas) : "ninguna"}.`;
}

/**
 * Procesa un mensaje del paciente y regresa la respuesta de texto.
 * @returns {Promise<{texto: string, acciones: object[], uso: object}>}
 */
export async function responder(telefono, textoPaciente, { nombrePerfil } = {}) {
  // El historial ya incluye el mensaje actual (se guarda al llegar); lo quitamos para no duplicarlo.
  const previo = db.historialParaIA(telefono);
  if (previo.at(-1)?.role === "user" && previo.at(-1).content === textoPaciente) previo.pop();
  const messages = [
    ...previo,
    { role: "user", content: textoPaciente },
    { role: "system", content: contextoDelMomento(telefono, nombrePerfil) },
  ];
  const ctx = { telefono, acciones: [] };
  const uso = { entrada: 0, salida: 0, cache: 0 };

  for (let vuelta = 0; vuelta < 8; vuelta++) {
    const resp = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: EFFORT },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      tools: TOOLS,
      messages,
      ...(CON_RESPALDO ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
    });
    uso.entrada += resp.usage.input_tokens;
    uso.salida += resp.usage.output_tokens;
    uso.cache += resp.usage.cache_read_input_tokens ?? 0;

    if (resp.stop_reason === "refusal") {
      return { texto: `Disculpa, no puedo ayudarte con eso por aquí. Si necesitas algo de la clínica, con gusto te atiendo o puedes llamar al ${c.telefono_humano}.`, acciones: ctx.acciones, uso };
    }

    const llamadas = resp.content.filter((b) => b.type === "tool_use");
    if (resp.stop_reason !== "tool_use" || llamadas.length === 0) {
      const texto = resp.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
      return { texto: texto || "¿Me lo repites, por favor?", acciones: ctx.acciones, uso };
    }

    messages.push({ role: "assistant", content: resp.content });
    messages.push({
      role: "user",
      content: llamadas.map((b) => {
        let resultado;
        try {
          resultado = ejecutar(b.name, b.input, ctx);
        } catch (e) {
          resultado = { error: String(e.message || e) };
        }
        return { type: "tool_result", tool_use_id: b.id, content: JSON.stringify(resultado), is_error: Boolean(resultado?.error) };
      }),
    });
  }
  return { texto: `Perdón, tuve un problema. ¿Puedes intentarlo de nuevo o llamar al ${c.telefono_humano}?`, acciones: ctx.acciones, uso };
}
