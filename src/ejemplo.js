// Datos ficticios para enseñar el panel (/panel.html?ejemplo) sin abrir la agenda de ningún cliente. No toca la base.
import * as agenda from "./agenda.js";
import { armarExcel } from "./exportar.js";
import { calcular, limites } from "./registro.js";

const NOMBRES = ["Ana Torres", "Luis Herrera", "Carmen Ortiz", "Jorge Salas", "Paola Ríos", "Raúl Medina", "Elena Cruz", "Iván Soto", "Rosa Vega", "Diego Luna"];
const RESUMENES = {
  cita: "Pidió una cita y quedó agendada.", precio: "Preguntó precios y dijo que lo piensa.", informacion: "Preguntó por estacionamiento y horario.",
  cambio: "Movió su cita a otro día.", cancelacion: "Canceló su cita.", urgencia: "Pidió atención el mismo día y quedó agendada.", recado: "Pidió que le llame una persona.", colgo: "",
};
const PREGUNTAS = ["¿Hacen endodoncias?", "¿Tienen convenio con mi seguro?", "¿Hacen endodoncias?", "¿Atienden en domingo?", "¿Hacen endodoncias?", "¿Tienen convenio con mi seguro?"];
// Al azar pero siempre igual para el mismo mes: así la demo no cambia entre una visita y otra.
function azar(semilla) {
  let s = semilla;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

function datosEjemplo(mes) {
  const r = azar(Number(mes.replace("-", ""))), de = (l) => l[Math.floor(r() * l.length)];
  const [inicio, fin] = limites(mes).map(Date.parse), llamadas = [], citas = [];
  const horas = [8, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12, 13, 14, 15, 16, 16, 17, 17, 18, 18, 19, 19, 20, 21];
  const motivos = ["cita", "cita", "cita", "cita", "cita", "precio", "precio", "precio", "informacion", "informacion", "cambio", "cancelacion", "urgencia", "recado", "colgo"];
  for (let i = 0; i < 186; i++) {
    const t = inicio + Math.floor(r() * ((fin - inicio) / 864e5)) * 864e5 + (de(horas) * 60 + Math.floor(r() * 60)) * 60000;
    const motivo = de(motivos), agendo = (motivo === "cita" && r() < 0.8) || motivo === "urgencia";
    const segundos = motivo === "colgo" ? 12 : Math.round((agendo ? 110 : 60) + r() * 65), precio = r(), cancelada = r() < 0.08;
    const desde = `5255000${String(i).padStart(5, "0")}`;
    if (t > Date.now()) continue;
    llamadas.push({ id: `ej_${i}`, desde, inicio: new Date(t).toISOString(), segundos, motivo, resumen: RESUMENES[motivo], noSupo: motivo === "informacion" && r() < 0.35 ? [de(PREGUNTAS)] : [] });
    if (agendo) {
      const s = motivo === "urgencia" ? agenda.buscarServicio("Urgencia dental") : agenda.clinica.servicios[precio < 0.35 ? 0 : precio < 0.7 ? 1 : precio < 0.85 ? 2 : precio < 0.9 ? 3 : 5];
      citas.push({ servicio: s.nombre, precio: s.precio, canal: "llamada", telefono: desde, llamadaDesde: desde, creada: new Date(t + segundos * 700).toISOString(), estado: cancelada ? "cancelada" : "confirmada" });
    }
  }
  for (let i = 0; i < 24; i++) {
    const t = inicio + r() * (fin - inicio), s = de(agenda.clinica.servicios);
    if (t < Date.now()) citas.push({ servicio: s.nombre, precio: s.precio, canal: "whatsapp", telefono: "", creada: new Date(t).toISOString(), estado: "confirmada" });
  }
  return { llamadas, citas };
}
export function reporteEjemplo(mes) {
  const { llamadas, citas } = datosEjemplo(mes);
  return calcular(mes, llamadas, citas);
}

// Los días pasados se inventan; de hoy en adelante son las mismas citas que se ven en la agenda del ejemplo.
export function excelEjemplo(desde, hasta) {
  const { hoy, citas } = estadoEjemplo(), lista = citas.filter((c) => c.fecha >= desde && c.fecha <= hasta), llamadas = [];
  for (let fecha = desde; fecha < hoy && fecha <= hasta; fecha = agenda.sumarDias(fecha, 1)) {
    const r = azar(Number(fecha.replaceAll("-", "")));
    for (const hora of ["09:30", "11:00", "12:30", "16:00", "17:30"]) {
      const s = agenda.clinica.servicios[Math.floor(r() * 5)], n = Math.floor(r() * 1000), va = r() < 0.6;
      if (!va || !agenda.abierta(fecha, hora)) continue;
      lista.push({ id: String(470000 + n), telefono: `5255000${String(n).padStart(5, "0")}`, nombre: NOMBRES[n % NOMBRES.length], servicio: s.nombre, precio: s.precio, fecha, hora,
        inicioUTC: agenda.aUTC(fecha, hora).toISOString(), estado: r() < 0.1 ? "cancelada" : "confirmada", canal: n % 3 ? "llamada" : "whatsapp", notas: "" });
    }
  }
  for (let mes = desde.slice(0, 7); mes <= hasta.slice(0, 7); mes = agenda.sumarDias(`${mes}-28`, 4).slice(0, 7)) {
    llamadas.push(...datosEjemplo(mes).llamadas.filter((l) => { const { fecha } = agenda.enLocal(new Date(l.inicio)); return fecha >= desde && fecha <= hasta; }));
  }
  return armarExcel(desde, hasta, lista, llamadas);
}

export function estadoEjemplo() {
  const hoy = agenda.ahoraLocal().fecha, citas = [];
  for (let d = 0, n = 0; citas.length < 9; d++) {
    const fecha = agenda.sumarDias(hoy, d);
    for (const hora of ["10:00", "12:30", "17:00"]) {
      if (!agenda.abierta(fecha, hora)) continue;
      const s = agenda.clinica.servicios[n % 5];
      citas.push({ id: String(480100 + n), telefono: `5255000${String(n).padStart(5, "0")}`, nombre: NOMBRES[n % NOMBRES.length], servicio: s.nombre, precio: s.precio, fecha, hora,
        cuando: `${agenda.fechaBonita(fecha)} · ${agenda.horaBonita(hora)}`, inicioUTC: agenda.aUTC(fecha, hora).toISOString(), estado: "confirmada", canal: n % 3 ? "llamada" : "whatsapp", recordatorios: {}, notas: "" });
      n++;
    }
  }
  return { clinica: { nombre: agenda.clinica.nombre, asistente: agenda.clinica.asistente }, whatsapp: true, permanentes: true, hoy, citas, conversaciones: [], eventos: [] };
}

export function sospechosasEjemplo() {
  const ayer = agenda.sumarDias(agenda.ahoraLocal().fecha, -1);
  return {
    llamadas: [{ id: "ej_s1", cuando: `${agenda.fechaBonita(ayer)} · ${agenda.horaBonita("16:42")}`, desde: "525500099999", resumen: "Dijo ser autoridad y exigió un depósito para evitar una multa.", bloqueado: false }],
    otrosBloqueados: [],
  };
}
