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
