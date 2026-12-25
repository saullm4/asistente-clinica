// Un mismo celular mexicano llega escrito de varias formas: 5512345678 (dictado en una llamada),
// +525512345678 (identificador de llamadas) o 5215512345678 (WhatsApp). Aquí se unifican.
export function normalizarTelefono(t) {
  if (/[a-z]/i.test(String(t ?? ""))) return ""; // sesiones del simulador ("sim-…") y variables sin valor
  const d = String(t ?? "").replace(/\D/g, "");
  if (d.length === 10) return "52" + d;
  if (d.length === 13 && d.startsWith("521")) return "52" + d.slice(3);
  if (d.length === 12 && d.startsWith("044")) return ""; // le falta un dígito
  return d.length >= 11 && d.length <= 15 ? d : "";
}

// Todas las formas en que ese número pudo quedar guardado.
export function variantes(t) {
  const n = normalizarTelefono(t);
  const todas = [String(t ?? ""), n, n.length === 12 && n.startsWith("52") ? "521" + n.slice(2) : ""];
  return [...new Set(todas.filter(Boolean))];
}

// Convierte un número dictado a dígitos: "cinco cinco, diez, catorce, treinta y dos" → "55101432".
// Regresa "" si hay algo que no se puede leer con seguridad, para no rechazar un número bueno.
const PALABRAS = Object.fromEntries([
  ..."cero uno dos tres cuatro cinco seis siete ocho nueve".split(" ").map((p, i) => [p, String(i)]),
  ..."diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve"
    .split(" ").map((p, i) => [p, String(i + 10)]),
  ..."treinta cuarenta cincuenta sesenta setenta ochenta noventa".split(" ").map((p, i) => [p, String((i + 3) * 10)]),
]);
export function digitosDictados(texto) {
  const partes = String(texto ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  const esUnidad = (p) => /^[1-9]$/.test(PALABRAS[p] ?? "");
  let salida = "";
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i], v = /^\d+$/.test(p) ? p : PALABRAS[p];
    if (!v) return "";
    const decena = /^[3-9]0$/.test(v) && PALABRAS[p];
    if (decena && partes[i + 1] === "y" && esUnidad(partes[i + 2])) { salida += v[0] + PALABRAS[partes[i + 2]]; i += 2; }
    else if (decena && esUnidad(partes[i + 1])) return ""; // "cincuenta cinco": ¿55 o 505?
    else salida += v;
  }
  return salida;
}
