// El chat web es público y cada mensaje cuesta IA: estos topes evitan abusos y sustos en la cuenta.
const HORA = 60 * 60 * 1000;
const POR_VISITANTE = Number(process.env.CHAT_MAX_POR_HORA) || 60;
const TOTAL = Number(process.env.CHAT_MAX_TOTAL_POR_HORA) || 600;
let inicio = Date.now();
let total = 0;
let cuentas = new Map();

export function permitir(...claves) {
  if (Date.now() - inicio > HORA) { inicio = Date.now(); total = 0; cuentas = new Map(); }
  if (total >= TOTAL || claves.some((k) => (cuentas.get(k) || 0) >= POR_VISITANTE)) return false;
  total++;
  for (const k of claves) cuentas.set(k, (cuentas.get(k) || 0) + 1);
  return true;
}
