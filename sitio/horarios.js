// Fechas, horarios libres y lectura de frases sencillas. Lo usan el navegador y el servidor de las demos.
export const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
export const NUM = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12 };
const NUMS = Object.keys(NUM).join("|");

export const normal = (t) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();

export function hora12(m) {
  const h = Math.floor(m / 60), min = String(m % 60).padStart(2, "0");
  return `${h % 12 || 12}:${min} ${h < 12 ? "a.m." : "p.m."}`;
}
export const enDias = (base, n) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + n);
export const diasEntre = (hoy, fecha) => Math.round((enDias(fecha, 0) - enDias(hoy, 0)) / 864e5);
export function nombreDia(fecha, hoy) {
  const largo = `${DIAS[fecha.getDay()]} ${fecha.getDate()}`;
  return diasEntre(hoy, fecha) === 1 ? `mañana, ${largo}` : `el ${largo}`;
}
export const fechaISO = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function deISO(t) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t || "");
  const d = m && new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d && fechaISO(d) === t ? d : null;
}
export function deHora(t) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t || "");
  return m && m[1] < 24 && m[2] < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}
export const aHora = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function diasAbiertos(neg, hoy, cuantos) {
  const l = [];
  for (let n = 1; l.length < cuantos; n++) if (enDias(hoy, n).getDay() !== neg.cerrado) l.push(enDias(hoy, n));
  return l;
}

// Primer recurso (doctor, mesa, estilista) libre a esa hora, o -1.
export function recursoLibre(neg, ini, dura) {
  if (ini < neg.abre || ini + dura > neg.cierra) return -1;
  return neg.recursos.findIndex((_, r) => !neg.ocupado.some(([rr, a, d]) => rr === r && ini < a + d && ini + dura > a));
}
export function libres(neg, dura) {
  const l = [];
  for (let m = neg.abre; m < neg.cierra; m += 30) if (recursoLibre(neg, m, dura) >= 0) l.push(m);
  return l;
}
export function sugerir(neg, dura, { turno, cerca, cuantas = 3 } = {}) {
  let l = libres(neg, dura);
  if (turno === "manana") l = l.filter((m) => m < 720).concat(l.filter((m) => m >= 720));
  if (turno === "tarde") l = l.filter((m) => m >= 720 && m < 1140).concat(l.filter((m) => m < 720));
  if (turno === "noche") l = l.filter((m) => m >= 1140).concat(l.filter((m) => m < 1140).reverse());
  if (cerca != null) return [...l].sort((a, b) => Math.abs(a - cerca) - Math.abs(b - cerca)).slice(0, cuantas).sort((a, b) => a - b);
  const grupo = turno ? l.slice(0, 5) : l;
  return [...new Set([0, 0.45, 0.85].slice(0, cuantas).map((f) => grupo[Math.floor(f * grupo.length)]))].sort((a, b) => a - b);
}

// Saca los datos de una frase ya normalizada. Solo regresa lo que la frase dice.
export function leer(t, neg, hoy, paso) {
  let x = ` ${t} `;
  const d = {};
  const s = neg.servicios?.find((v) => v.claves.some((c) => x.includes(c)));
  if (s) d.servicio = s;

  if (neg.personas) {
    const con = x.match(new RegExp(`\\b(\\d+|${NUMS}) (personas?|comensales|adultos)\\b`)) || x.match(new RegExp(`\\b(?:mesa|reserv\\w*|somos)(?: \\w+)?(?: para)? (\\d+|${NUMS})\\b`));
    const solo = paso === "personas" && x.match(new RegExp(`\\b(\\d+|${NUMS})\\b`));
    const p = con || solo;
    if (p) {
      x = x.replace(p[0], " ");
      d.personas = NUM[p[1]] || Number(p[1]);
    }
  }

  const tm = x.match(/(?:por|en|de) la (manana|tarde|noche)/);
  if (tm) d.turno = tm[1];
  const sinTurno = x.replace(/(?:por|en|de) la manana/g, " ");
  if (/\bpasado manana\b/.test(sinTurno)) d.dia = enDias(hoy, 2);
  else if (/\bmanana\b/.test(sinTurno)) d.dia = enDias(hoy, 1);
  else if (/\bhoy\b/.test(sinTurno)) d.hoy = true;
  else {
    const i = DIAS.findIndex((n) => new RegExp(`\\b${normal(n)}\\b`).test(sinTurno));
    if (i >= 0) d.dia = enDias(hoy, (i - hoy.getDay() + 7) % 7 || 7);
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
    if (h < 24 && min < 60) d.hora = h * 60 + min;
  }
  return d;
}
