// Botón "Descargar Excel" del panel: citas y llamadas entre dos fechas, las dos incluidas.
import * as agenda from "./agenda.js";
import * as db from "./db.js";
import { crearLibro } from "./excel.js";
import { MOTIVOS } from "./registro.js";
import { normalizarTelefono } from "./telefonos.js";

const CANALES = { whatsapp: "WhatsApp", llamada: "Llamada", recepcion: "Recepción" };
const ESTADOS = { confirmada: "Confirmada", cancelada: "Cancelada" };
const COLUMNAS_CITAS = [
  { titulo: "Fecha", ancho: 13, tipo: "fecha" }, { titulo: "Hora", ancho: 12, tipo: "hora" }, { titulo: "Nombre", ancho: 28 }, { titulo: "Celular", ancho: 17 },
  { titulo: "Servicio", ancho: 28 }, { titulo: "Precio", ancho: 12, tipo: "dinero" }, { titulo: "Estado", ancho: 13 }, { titulo: "Agendada por", ancho: 16 }, { titulo: "Folio", ancho: 10 }, { titulo: "Notas", ancho: 36 },
];
const COLUMNAS_LLAMADAS = [
  { titulo: "Fecha", ancho: 13, tipo: "fecha" }, { titulo: "Hora", ancho: 12, tipo: "hora" }, { titulo: "Número", ancho: 17 }, { titulo: "Motivo", ancho: 22 },
  { titulo: "Duración (min)", ancho: 17, tipo: "duracion" }, { titulo: "Resumen", ancho: 70 },
];

// Los de México a 10 dígitos, como se marcan; los demás con su clave de país.
function celular(t) {
  const n = normalizarTelefono(t);
  if (!n) return String(t ?? "").startsWith("sim-") ? "Simulador" : String(t ?? "");
  return /^52\d{10}$/.test(n) ? n.slice(2) : `+${n}`;
}
const num = (n) => n.toLocaleString("es-MX");
const varios = (n, uno, muchos) => `${num(n)} ${n === 1 ? uno : muchos}`;

// Regresa el problema del rango, o null si está bien.
export function rangoInvalido(desde, hasta) {
  if (!agenda.esFecha(desde) || !agenda.esFecha(hasta)) return "Elige las dos fechas.";
  if (hasta < desde) return "La segunda fecha debe ser después de la primera.";
  if (hasta > agenda.sumarDias(desde, 365)) return "Se puede descargar un año como máximo. Para más tiempo, descarga un archivo por año.";
  return null;
}

export function armarExcel(desde, hasta, citas, llamadas) {
  const f = (x) => x.split("-").reverse().join("/"), titulo = `${agenda.clinica.nombre} · del ${f(desde)} al ${f(hasta)}`;
  const vigentes = citas.filter((c) => c.estado === "confirmada"), canceladas = citas.length - vigentes.length;
  const minutos = Math.ceil(llamadas.reduce((n, l) => n + l.segundos, 0) / 60);
  return crearLibro([
    {
      nombre: "Citas", titulo, columnas: COLUMNAS_CITAS,
      nota: `${varios(vigentes.length, "cita confirmada", "citas confirmadas")} con valor de $${num(vigentes.reduce((n, c) => n + c.precio, 0))} · ${varios(canceladas, "cancelada", "canceladas")}`,
      filas: [...citas].sort((a, b) => a.inicioUTC.localeCompare(b.inicioUTC))
        .map((c) => [c.fecha, c.hora, c.nombre, celular(c.telefono), c.servicio, c.precio, ESTADOS[c.estado], CANALES[c.canal] ?? c.canal, c.id, c.notas]),
    },
    {
      nombre: "Llamadas", titulo, columnas: COLUMNAS_LLAMADAS, nota: `${varios(llamadas.length, "llamada", "llamadas")} · ${varios(minutos, "minuto", "minutos")}`,
      filas: [...llamadas].sort((a, b) => a.inicio.localeCompare(b.inicio)).map((l) => {
        const { fecha, hora } = agenda.enLocal(new Date(l.inicio));
        return [fecha, hora, l.desde ? celular(l.desde) : "Número oculto", MOTIVOS[l.motivo] || "Sin clasificar", l.segundos, l.resumen];
      }),
    },
  ]);
}

export async function excel(desde, hasta) {
  const rango = [agenda.aUTC(desde, "00:00").toISOString(), agenda.aUTC(agenda.sumarDias(hasta, 1), "00:00").toISOString()];
  const [citas, llamadas] = await Promise.all([db.citasEntre(...rango), db.llamadasEntre(...rango)]);
  await db.registrarEvento("excel_descargado", `Citas del ${agenda.fechaBonita(desde)} al ${agenda.fechaBonita(hasta)}`);
  return armarExcel(desde, hasta, citas, llamadas);
}
