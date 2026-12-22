// Conversación guiada de las demos. No usa red ni guarda nada: todo pasa en el navegador.
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const NUM = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12 };
const NUMS = Object.keys(NUM).join("|");

export const normal = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

export function hora12(m) {
  const h = Math.floor(m / 60), min = String(m % 60).padStart(2, "0");
  return `${h % 12 || 12}:${min} ${h < 12 ? "a.m." : "p.m."}`;
}
const enDias = (base, n) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
export function nombreDia(fecha, hoy) {
  const n = Math.round((enDias(fecha, 0) - enDias(hoy, 0)) / 864e5);
  const largo = `${DIAS[fecha.getDay()]} ${fecha.getDate()}`;
  return n === 1 ? `mañana, ${largo}` : `el ${largo}`;
}

export function crearConversacion(neg, hoy = new Date()) {
  const abiertos = [];
  for (let n = 1; abiertos.length < 3; n++) if (enDias(hoy, n).getDay() !== neg.cerrado) abiertos.push(enDias(hoy, n));

  let datos = {}, cita = null, activo = false, paso = null, turno = null, opciones = [];

  const dura = () => datos.servicio?.dura || neg.dura || 45;
  const ocupados = () => neg.ocupado.map(([r, ini, d]) => [r, ini, ini + d]);
  const recursoLibre = (ini) => {
    if (ini < neg.abre || ini + dura() > neg.cierra) return -1;
    return neg.recursos.findIndex((_, r) => !ocupados().some(([rr, a, b]) => rr === r && ini < b && ini + dura() > a));
  };
  const libres = () => {
    const l = [];
    for (let m = neg.abre; m < neg.cierra; m += 30) if (recursoLibre(m) >= 0) l.push(m);
    return l;
  };
  const sugerir = (cerca) => {
    let l = libres();
    if (turno === "manana") l = l.filter((m) => m < 720).concat(l.filter((m) => m >= 720));
    if (turno === "tarde") l = l.filter((m) => m >= 720 && m < 1140).concat(l.filter((m) => m < 720));
    if (turno === "noche") l = l.filter((m) => m >= 1140).concat(l.filter((m) => m < 1140).reverse());
    if (cerca != null) return [...l].sort((a, b) => Math.abs(a - cerca) - Math.abs(b - cerca)).slice(0, 3).sort((a, b) => a - b);
    const grupo = turno ? l.slice(0, 5) : l;
    return [...new Set([0, 0.45, 0.85].map((f) => grupo[Math.floor(f * grupo.length)]))].sort((a, b) => a - b);
  };

  function leer(t) {
    let x = ` ${t} `;
    const s = neg.servicios?.find((v) => v.claves.some((c) => x.includes(c)));
    if (s) datos.servicio = s;
    let aviso = null;

    if (neg.personas) {
      const con = x.match(new RegExp(`\\b(\\d+|${NUMS}) (personas?|comensales|adultos)\\b`)) || x.match(new RegExp(`\\b(?:mesa|reserv\\w*|somos)(?: \\w+)?(?: para)? (\\d+|${NUMS})\\b`));
      const solo = paso === "personas" && x.match(new RegExp(`\\b(\\d+|${NUMS})\\b`));
      const p = con || solo;
      if (p) {
        const n = NUM[p[1]] || Number(p[1]);
        x = x.replace(p[0], " ");
        if (n > neg.personas) aviso = `Para más de ${neg.personas} personas te atiende alguien del equipo. Ya le avisé. ¿Quieres apartar mientras una mesa más chica?`;
        else if (n > 0) datos.personas = n;
      }
    }

    const tm = x.match(/(?:por|en|de) la (manana|tarde|noche)/);
    if (tm) turno = tm[1];
    const sinTurno = x.replace(/(?:por|en|de) la manana/g, " ");
    let dia = null;
    if (/\bpasado manana\b/.test(sinTurno)) dia = enDias(hoy, 2);
    else if (/\bmanana\b/.test(sinTurno)) dia = enDias(hoy, 1);
    else if (/\bhoy\b/.test(sinTurno)) aviso = "Para hoy ya no me quedan lugares. ¿Qué otro día te acomoda?";
    else {
      const i = DIAS.findIndex((d) => new RegExp(`\\b${normal(d)}\\b`).test(sinTurno));
      if (i >= 0) dia = enDias(hoy, (i - hoy.getDay() + 7) % 7 || 7);
    }
    if (dia) {
      if (dia.getDay() === neg.cerrado) aviso = `El ${DIAS[neg.cerrado]} no abrimos. ¿Qué otro día te acomoda?`;
      else datos.dia = dia;
    }

    const conA = x.match(new RegExp(`\\b(?:a las?|las) (\\d{1,2}|${NUMS})(?::(\\d{2})| y (media|cuarto))?`));
    const exacta = x.match(/\b(\d{1,2}):(\d{2})\b/) || x.match(/\b(\d{1,2})()() ?(?:am|pm|a\.m|p\.m|hrs|horas)\b/);
    const suelta = paso === "hora" && x.match(new RegExp(`\\b(\\d{1,2}|${NUMS})(?::(\\d{2})| y (media|cuarto))?\\b`));
    const m = conA || exacta || suelta;
    if (m) {
      let h = NUM[m[1]] || Number(m[1]);
      const min = m[3] === "media" ? 30 : m[3] === "cuarto" ? 15 : Number(m[2] || 0);
      const pm = /p\.? ?m|tarde|noche/.test(x), am = /a\.? ?m\b|de la manana/.test(x);
      if (h < 12 && (pm || (!am && h * 60 + min < neg.abre))) h += 12;
      if (h < 24 && min < 60) datos.pedida = h * 60 + min;
    }
    return aviso;
  }

  // Pide el siguiente dato que falta o registra la cita.
  function seguir(antes = "") {
    const r = (texto, rapidas) => ({ texto: limpio((antes ? antes + " " : "") + texto), rapidas });
    activo = true;
    if (neg.servicios && !datos.servicio) { paso = "servicio"; return r(neg.pregunta, neg.servicios.map((s) => s.nombre)); }
    if (neg.personas && !datos.personas) { paso = "personas"; return r(neg.pregunta, ["2 personas", "4 personas", "6 personas"]); }
    if (!datos.dia) {
      paso = "dia";
      return r("¿Qué día te acomoda?", abiertos.map((d) => { const n = nombreDia(d, hoy).replace(/^el /, ""); return n[0].toUpperCase() + n.slice(1); }));
    }
    if (datos.pedida != null) {
      if (recursoLibre(datos.pedida) >= 0) datos.hora = datos.pedida;
      else {
        const ops = sugerir(datos.pedida), fuera = datos.pedida < neg.abre || datos.pedida + dura() > neg.cierra;
        const p = hora12(datos.pedida);
        datos.pedida = null; paso = "hora"; opciones = ops;
        return r(`${fuera ? `A las ${p} no alcanzo a atenderte` : `A las ${p} ya no tengo lugar`}. Tengo ${lista(ops.map(hora12))}. ¿Cuál prefieres?`, ops.map(hora12));
      }
      datos.pedida = null;
    }
    if (datos.hora == null || recursoLibre(datos.hora) < 0) {
      paso = "hora";
      const ops = opciones = sugerir();
      return r(`Para ${nombreDia(datos.dia, hoy)}, tengo ${lista(ops.map(hora12))}. ¿Cuál te queda mejor?`, ops.map(hora12));
    }
    if (!datos.nombre) { paso = "nombre"; return r(`Perfecto, ${hora12(datos.hora)}. ¿A nombre de quién?`, ["Alex", "Andrea Ruiz"]); }
    const que = neg.personas ? `Mesa para ${datos.personas}` : datos.servicio.nombre;
    cita = { que, dia: datos.dia, inicio: datos.hora, dura: dura(), recurso: recursoLibre(datos.hora), nombre: datos.nombre };
    activo = false; paso = null;
    return { ...r(`Listo, ${datos.nombre}. ${neg.personas ? "Tu reservación" : "Tu cita"} quedó para ${nombreDia(cita.dia, hoy)}, a las ${hora12(cita.inicio)}. Te mando un recordatorio antes.`, ["Cambiar la hora", "Cancelar", "Gracias"]), cita };
  }
  const limpio = (t) => t.replace(/m\.\./g, "m.").replace(/([Aa]) las 1:/g, "$1 la 1:");
  const lista = (l) => l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} y ${l.at(-1)}`;
  const precios = () => neg.precios || `${neg.servicios.map((s) => `${s.nombre}: ${s.precio}`).join(". ")}.`;

  function pregunta(t) {
    for (const [re, resp] of neg.extras) if (re.test(t)) return resp;
    if (/cuanto|precio|cuesta|costo|cobran|vale\b/.test(t)) {
      const s = neg.servicios?.find((v) => v.claves.some((c) => t.includes(c)));
      return s ? `${s.nombre}: ${s.precio}. Dura ${s.dura} minutos.` : precios();
    }
    if (/horario|abren|cierran|abierto|que hora/.test(t)) return neg.horario;
    if (/donde|ubicacion|direccion|estacionamiento|llegar/.test(t)) return neg.ubicacion;
    if (/tarjeta|efectivo|pago|pagar|transferencia/.test(t)) return neg.pago;
    if (/robot|eres una persona|eres real|inteligencia/.test(t)) return "Soy un asistente virtual. Si prefieres, te paso con una persona.";
    return null;
  }

  function responder(texto) {
    const t = normal(texto);
    if (/(pasar?|pasas|hablar|comunic\w*|atienda) .*(persona|alguien|humano|gerente|encargad)|^una persona/.test(t)) {
      activo = false; paso = null;
      return { texto: "Claro. Ya le avisé al equipo y una persona sigue contigo en esta misma conversación.", rapidas: neg.frases.slice(0, 2), aviso: "Una persona del equipo recibió el aviso" };
    }
    if (/cancel|ya no (voy|quiero|puedo)/.test(t)) {
      const habia = cita, enCurso = activo; cita = null; datos = {}; activo = false; paso = null; turno = null;
      return { texto: habia ? `Listo, cancelé tu ${neg.cita}. El lugar queda libre para alguien más.` : enCurso ? "Sin problema, no aparté nada. ¿Te ayudo con otra cosa?" : `No tienes una ${neg.cita} activa. ¿Quieres hacer una?`, rapidas: neg.frases, cancelada: !!habia };
    }
    if (cita && /cambi|mover|reagend|otra hora|otro dia/.test(t)) {
      datos.hora = null; turno = null;
      if (/dia/.test(t)) datos.dia = null;
      const aviso = leer(t);
      return seguir(aviso || "Claro, la movemos.");
    }

    const resp = pregunta(t);
    if (resp) {
      if (activo) return seguir(resp);
      return { texto: `${resp} ¿Te ayudo con una ${neg.cita}?`, rapidas: [neg.personas ? "Sí, reservar mesa" : "Sí, agendar", ...neg.frases.filter((f) => normal(f) !== t).slice(0, 2)] };
    }
    if (paso === "nombre") {
      const n = texto.replace(/^\s*(hola,?\s*)?(me llamo|soy|mi nombre es|a nombre de|es|para)\s+/i, "").replace(/[^\p{L}\s.'-]/gu, "").trim();
      const cambia = /\b(\d|manana|hora|dia|las)\b/.test(t);
      if (!cambia && n.length > 1 && n.length <= 40) { datos.nombre = n.replace(/(^|\s)\p{L}/gu, (c) => c.toUpperCase()); return seguir(); }
      if (!cambia) return { texto: "¿Me das solo tu nombre, por favor?", rapidas: ["Alex", "Andrea Ruiz"] };
    }

    const antes = JSON.stringify([datos.servicio?.nombre, datos.personas, datos.dia, datos.pedida, turno]);
    if (cita && !activo && /agend|reserv|otra|cita|mesa/.test(t)) { datos = {}; turno = null; }
    if (paso === "nombre") datos.hora = null;
    if (activo && /otro dia/.test(t)) { datos.dia = null; return seguir(); }
    const orden = paso === "hora" && t.match(/\b(primer|segund|tercer|ultim)/);
    if (orden) { const l = opciones; datos.pedida = { primer: l[0], segund: l[1], tercer: l[2], ultim: l.at(-1) }[orden[1]] ?? l[0]; return seguir(); }
    const aviso = leer(t);
    const algo = antes !== JSON.stringify([datos.servicio?.nombre, datos.personas, datos.dia, datos.pedida, turno]);
    if (aviso) { if (/hoy|abrimos/.test(aviso)) { datos.dia = null; const s = seguir(); return { ...s, texto: paso === "dia" ? aviso : `${aviso.split(". ")[0]}. ${s.texto}` }; } activo = true; paso = "personas"; return { texto: aviso, rapidas: ["2 personas", "8 personas", "10 personas"] }; }
    if (!activo && /^(gracias|muchas gracias|ok|perfecto|listo|adios|bye)/.test(t)) return { texto: "Con gusto. Aquí estoy a cualquier hora.", rapidas: neg.frases, fin: true };
    if (algo || /agend|reserv|cita|mesa|^si\b|quiero|quisiera|lugar|disponib/.test(t)) return seguir();
    if (activo) return seguir("No te entendí bien.");
    if (/^(hola|buen|que tal|hey)/.test(t)) return { texto: `¡Hola! ¿Te ayudo con una ${neg.cita} o tienes una pregunta?`, rapidas: neg.frases };
    return { texto: `Eso se lo paso a una persona del equipo para no darte un dato equivocado. ¿Te ayudo mientras con una ${neg.cita}?`, rapidas: neg.frases };
  }

  return {
    diaInicial: abiertos[0],
    saludo: () => ({ texto: `Hola, soy el asistente virtual de ${neg.nombre}. ¿En qué te ayudo?`, rapidas: neg.frases }),
    responder,
    cita: () => cita,
  };
}
