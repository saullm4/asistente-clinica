// La cabeza de la llamada: recibe lo que se entendió y decide qué grabaciones suenan. No toca audio ni red.
import { FRASES, temasDe } from "./frases.js";
import { normal, leer, recursoLibre, sugerir, diasEntre, fechaISO, deISO, deHora, aHora } from "./horarios.js";

const ORDEN = [[/\bprimer/, 0], [/\b(segund|ultim)/, 1]];
const CORTESIA = /^(no )?(muchas |mil )?gracias( es todo| hasta luego| adios| muy amable)*$|^(adios|hasta luego|bye|nos vemos)$|^(no )?(ya )?(es|seria|eso es|eso seria) todo( (muchas )?gracias)?$/;

export function crearTelefonista(clave, neg, hoy = new Date()) {
  let d = {}, cita = null, paso = null, turno = null, ops = [], activo = false, perdidas = 0;
  const dura = () => d.servicio?.dura || neg.dura || 45;

  function preguntar() {
    activo = true;
    if (neg.servicios && !d.servicio) { paso = "servicio"; return ["pregunta"]; }
    if (neg.personas && !d.personas) { paso = "personas"; return ["pregunta"]; }
    if (!d.dia) { paso = "dia"; return ["dia"]; }
    const cual = diasEntre(hoy, d.dia) === 1 ? "manana" : d.dia.getDay();
    const ofrecer = (intro, cerca) => {
      ops = sugerir(neg, dura(), { turno, cerca, cuantas: 2 }); paso = "hora"; d.hora = null;
      return [...intro, `m${ops[0]}`, ...(ops[1] != null ? ["o_bien", `f${ops[1]}`] : []), "cual"];
    };
    if (d.pedida != null) {
      const p = Math.round(d.pedida / 30) * 30;
      d.pedida = null;
      if (recursoLibre(neg, p, dura()) >= 0) d.hora = p;
      else return ofrecer([p < neg.abre || p + dura() > neg.cierra ? "fuera" : "ocupada", "tengo"], p);
    }
    if (d.hora == null || recursoLibre(neg, d.hora, dura()) < 0) return ofrecer([`para_${cual}`]);
    if (!d.nombre) { paso = "nombre"; return ["nombre"]; }
    cita = { que: neg.personas ? `Mesa para ${d.personas}` : d.servicio.nombre, dia: d.dia, inicio: d.hora, dura: dura(), recurso: recursoLibre(neg, d.hora, dura()), nombre: d.nombre };
    activo = false; paso = "mas"; turno = null;
    return [`quedo_${cual}`, `f${d.hora}`, "recordatorio"];
  }

  // Entiende sin red. `segura` dice si basta con esto o conviene preguntarle a Haiku.
  function local(texto) {
    const t = normal(texto).replace(/[¿?¡!.,;]+(?=\s|$)|[¿¡]/g, "").trim();
    const palabras = t.split(" ").length, l = leer(t, neg, hoy, paso);
    const r = { accion: "ninguna", temas: [], servicio: l.servicio, personas: l.personas, dia: l.dia, hoy: l.hoy, turno: l.turno, hora: l.hora };
    if (CORTESIA.test(t)) return { ...r, accion: "despedirse", segura: true };
    const pregunta = /cuanto|cuesta|precio|costo|cobran|tienen|puedo|puede|donde|que hora|horario|aceptan|\bhay\b/.test(t);
    const cambia = /cancel|cambi|mejor|otr[oa]|persona|humano/.test(t);
    const corta = palabras <= 6 && !pregunta && !cambia;

    if (paso === "nombre" && corta) {
      const n = texto.replace(/[.,;!¡¿?]/g, "").replace(/^\s*(hola\s+|s[ií]\s+|claro\s+)*(me llamo|soy|mi nombre es|al? nombre de|ser[ií]a|es|para|de)\s+/i, "").trim();
      if (n && !/\d/.test(n) && !l.dia && !/^(si|no|claro|ok|bueno)$/.test(normal(n))) return { ...r, servicio: null, personas: null, turno: null, hora: null, nombre: n.slice(0, 40), segura: true };
    }
    if (/^(si|claro|sale|va|ok|bueno|por favor|dale|perfecto|esta bien|me parece)( (si|claro|por favor|que si|gracias|bien))*$/.test(t)) return { ...r, accion: "si", segura: paso === "ofrecer" || paso === "mas" };
    if (/^(no|nada|asi esta bien)( (nada|gracias|asi|esta|bien|mas|por ahora))*$/.test(t)) return { ...r, accion: "no", segura: paso === "ofrecer" || paso === "mas" };
    if (paso === "hora" && corta) for (const [re, i] of ORDEN) if (re.test(t)) return { ...r, hora: ops[i] ?? ops[0], segura: true };
    const lleno = { servicio: l.servicio, personas: l.personas, dia: l.dia, hora: l.hora }[paso];
    if (lleno != null && corta) return { ...r, segura: true };

    // De aquí en adelante es el respaldo: palabras clave.
    if (/(pas|hablar|comuni|atien).*(persona|alguien|humano|gerente|encargad)/.test(t)) r.accion = "persona";
    else if (/cancel|ya no (voy|quiero|puedo)/.test(t)) r.accion = "cancelar";
    else if (cita && /cambi|mover|reagend|otra hora|otro dia/.test(t)) r.accion = "cambiar";
    else if (/agend|reserv|cita|mesa|apart|quiero|quisiera|disponib/.test(t)) r.accion = "agendar";
    r.temas = temasDe(clave).filter(([, f]) => f.re?.test(t)).map(([id]) => id).slice(0, 2);
    if (r.temas.includes("molestia")) r.temas = ["molestia"];
    if (!r.temas.length && /cuanto|precio|cuesta|costo|cobran/.test(t)) { r.temas = [l.servicio ? `precio${neg.servicios.indexOf(l.servicio)}` : "precios"]; r.servicio = null; }
    if (r.temas.includes("horario")) r.dia = r.hora = r.hoy = null;
    return r;
  }

  // Traduce la respuesta de Haiku al mismo formato.
  function deIA(j) {
    const dia = deISO(j.fecha);
    return {
      accion: j.accion, temas: (j.temas || []).filter((x) => FRASES[clave][x]?.texto || x === "no_se" || x === "otro_tema").slice(0, 2),
      servicio: neg.servicios?.find((s) => s.nombre === j.servicio), personas: neg.personas ? j.personas : 0,
      dia: dia && diasEntre(hoy, dia) !== 0 ? dia : null, hoy: !!dia && diasEntre(hoy, dia) === 0,
      turno: j.turno, hora: deHora(j.hora), nombre: paso === "nombre" ? j.nombre : "",
    };
  }

  const sale = (clips, mas = {}) => ({ clips, ...mas });

  function aplicar(e) {
    if (e.accion === "despedirse" || (e.accion === "no" && (paso === "ofrecer" || paso === "mas"))) return sale(["adios"], { colgar: true });
    if (e.accion === "persona") { activo = false; paso = "mas"; return sale(["persona"]); }
    if (e.accion === "cancelar") {
      const habia = cita, curso = activo;
      cita = null; d = {}; activo = false; turno = null; paso = habia || curso ? "mas" : "ofrecer";
      return sale([habia ? "cancelada" : curso ? "sin_apartar" : "sin_cita"], { cancelada: !!habia });
    }

    const clips = [...e.temas];
    let algo = false;
    // Si preguntó por un servicio, ya no hace falta volver a preguntarle cuál quiere.
    const interes = e.temas.includes("molestia") ? 1 : Number(e.temas.find((x) => /^precio\d$/.test(x))?.slice(-1) ?? -1);
    if (!d.servicio && neg.servicios?.[interes]) d.servicio = neg.servicios[interes];
    const nuevaCita = cita && e.accion === "agendar", cambio = cita && !nuevaCita && (e.accion === "cambiar" || e.dia || e.hora != null);
    if (nuevaCita) { d = {}; turno = null; }
    if (cambio) { d.hora = null; clips.push("cambiar"); algo = true; }

    if (e.servicio && e.servicio !== d.servicio) {
      if (!cita || nuevaCita || cambio) { d.servicio = e.servicio; if (d.hora != null) { d.pedida = d.hora; d.hora = null; } clips.push(`servicio${neg.servicios.indexOf(e.servicio)}`); algo = true; }
    }
    if (e.personas > (neg.personas || Infinity)) { activo = true; paso = "personas"; return sale([...clips, "grupo"]); }
    if (e.personas > 0 && e.personas !== d.personas) { d.personas = e.personas; clips.push(`mesa${e.personas}`); algo = true; }
    if (["manana", "tarde", "noche"].includes(e.turno)) { turno = e.turno; if (e.hora == null && paso === "hora") algo = true; }
    let freno = null;
    if (e.hoy) freno = "hoy_lleno";
    else if (e.dia) {
      const n = diasEntre(hoy, e.dia);
      if (n < 1 || n > 7) freno = "lejos";
      else if (e.dia.getDay() === neg.cerrado) freno = "cerrado";
      else { if (d.hora != null) { d.pedida = d.hora; d.hora = null; } d.dia = e.dia; algo = true; }
    }
    if (e.hora != null) { d.pedida = e.hora; d.hora = null; algo = true; }
    if (e.nombre) { d.nombre = e.nombre.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()); algo = true; }

    if (freno) {
      d.dia = null; activo = true; paso = "dia"; perdidas = 0;
      return sale([...clips, freno]);
    }
    const dijoSi = e.accion === "si";
    if (dijoSi && paso === "mas") return sale(["digame"]);
    if (algo || e.accion === "agendar" || e.accion === "cambiar" || (dijoSi && paso === "ofrecer")) {
      perdidas = 0;
      const antes = cita, sigue = preguntar();
      return sale([...clips, ...sigue], cita !== antes ? { cita } : {});
    }
    if (clips.length) {
      perdidas = 0;
      if (activo) return sale([...clips, ...repreguntar()]);
      const seguido = paso === "ofrecer" || cita;
      paso = seguido ? "mas" : "ofrecer";
      return sale([...clips, seguido ? "algo_mas" : "ofrecer"]);
    }
    if (activo && paso === "hora" && e.accion === "no") return sale(["otro_dia"]);
    if (activo && paso === "nombre" && dijoSi) return sale(["solo_nombre"]);
    return sale([++perdidas > 1 ? "repita2" : "repita"]);
  }
  const repreguntar = () => (paso === "nombre" ? ["solo_nombre"] : paso === "hora" ? [`m${ops[0]}`, ...(ops[1] != null ? ["o_bien", `f${ops[1]}`] : []), "cual"] : paso === "dia" ? ["dia"] : ["pregunta"]);

  // Lo mínimo que Haiku necesita saber de la llamada.
  const estado = () => ({
    paso: paso || "inicio", servicio: d.servicio?.nombre || "", personas: d.personas || 0, fecha: d.dia ? fechaISO(d.dia) : "",
    opciones: paso === "hora" ? ops.map(aHora) : [], cita: cita ? `${fechaISO(cita.dia)} ${aHora(cita.inicio)}` : "",
  });

  return { local, deIA, aplicar, estado };
}
