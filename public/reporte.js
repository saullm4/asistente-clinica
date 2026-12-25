// Pestaña "Reporte" del panel: resultados del mes, gráficas y lista de llamadas.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => Number(n).toLocaleString("es-MX");
const hora = (h) => `${h % 12 || 12} ${h < 12 ? "a. m." : "p. m."}`;
const duracion = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const varios = (n, uno, muchos) => `${num(n)} ${n === 1 ? uno : muchos}`;
export const nombreMes = (mes) => new Date(`${mes}-15T12:00:00Z`).toLocaleDateString("es-MX", { month: "long", year: "numeric", timeZone: "UTC" });

export function mesesAnteriores(hoy, n = 12) {
  const [y, m] = hoy.split("-").map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
}

export function avisoMinutos({ minutos, minutosIncluidos: tope }) {
  if (!tope) return "";
  if (minutos > tope) return `⚠ ${varios(minutos - tope, "minuto", "minutos")} de más`;
  return `${minutos >= tope * 0.8 ? "⚠ " : ""}Quedan ${num(tope - minutos)} de ${num(tope)}`;
}
export const medidor = ({ minutos, minutosIncluidos: tope }) => (tope
  ? `<div class="medidor" role="img" aria-label="${num(minutos)} de ${num(tope)} minutos"><i style="width:${Math.min(100, (minutos / tope) * 100)}%"></i></div>` : "");

const dato = (titulo, valor, nota, extra = "") => `<div class="kpi"><b>${valor}</b>${titulo}${extra}<small>${nota}</small></div>`;

function barras(lista) {
  if (!lista.length) return `<p class="vacio">Sin datos este mes.</p>`;
  const mayor = lista[0].total;
  return `<ul class="barras">${lista.map((x) => `<li><span>${esc(x.nombre)}</span><i><u style="width:${(x.total / mayor) * 100}%"></u></i><b>${num(x.total)}</b></li>`).join("")}</ul>`;
}

function columnas(porHora) {
  const con = porHora.flatMap((n, h) => (n ? [h] : []));
  if (!con.length) return `<p class="vacio">Sin datos este mes.</p>`;
  const desde = Math.min(8, con[0]), hasta = Math.max(20, con.at(-1)), mayor = Math.max(...porHora), pico = porHora.indexOf(mayor);
  const horas = Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i);
  return `<div class="columnas" role="img" aria-label="Llamadas por hora del día. La hora con más llamadas es ${hora(pico)}, con ${mayor}.">${horas.map((h) => `
    <div class="col" data-dato="${hora(h)}: ${varios(porHora[h], "llamada", "llamadas")}"><span>${h === pico ? num(mayor) : ""}</span><u style="height:${(porHora[h] / mayor) * 130}px"></u><small>${(h - desde) % 3 ? "" : hora(h)}</small></div>`).join("")}</div>
    <details class="tabla"><summary>Ver como tabla</summary><table><thead><tr><th>Hora</th><th>Llamadas</th></tr></thead><tbody>${horas.map((h) => `<tr><td>${hora(h)}</td><td>${porHora[h]}</td></tr>`).join("")}</tbody></table></details>`;
}

const resultado = (l) => l.citas.map((c) => `<span class="tag ${c.cancelada ? "canc" : "ok"}">${esc(c.servicio)} · $${num(c.precio)}${c.cancelada ? " · cancelada" : ""}</span>`).join(" ");

export function pintarReporte(nodo, r, clinica) {
  const c = r.citas;
  nodo.innerHTML = `
    <p class="titulo-impreso"><b>${esc(clinica.nombre)}</b> · Reporte de ${nombreMes(r.mes)}</p>
    <p class="frase">${r.llamadas || c.total
      ? `En ${nombreMes(r.mes)}, ${esc(clinica.asistente)} contestó <b>${varios(r.llamadas, "llamada", "llamadas")}</b> y agendó <b>${varios(c.total, "cita", "citas")}</b> con valor de <b>$${num(c.valor)}</b>.`
      : `Todavía no hay llamadas ni citas en ${nombreMes(r.mes)}.`}</p>
    <div class="kpis">
      ${dato("Llamadas atendidas", num(r.llamadas), `${num(r.fueraDeHorario)} fuera del horario de la clínica`)}
      ${dato("Citas agendadas", num(c.total), `${num(c.porLlamada)} por llamada, ${num(c.total - c.porLlamada)} por WhatsApp`)}
      ${dato("Valor agendado", `$${num(c.valor)}`, c.canceladas ? `Sin contar ${varios(c.canceladas, "cancelada", "canceladas")}` : "Ninguna cancelada")}
      ${dato("Minutos usados", num(r.minutos), avisoMinutos(r), medidor(r))}
    </div>
    <div class="graficas">
      <section class="ancha"><h2>Llamadas por hora del día</h2>${columnas(r.porHora)}</section>
      <section><h2>Por qué llaman</h2>${barras(r.motivos)}</section>
      <section><h2>Servicios más agendados</h2>${barras(r.servicios)}</section>
      <section class="ancha"><h2>Lo que ${esc(clinica.asistente)} no supo contestar</h2>${r.noSupo.length
        ? `<ul class="preguntas">${r.noSupo.map((p) => `<li>${esc(p.nombre)}${p.total > 1 ? ` <small>${p.total} veces</small>` : ""}</li>`).join("")}</ul>`
        : `<p class="vacio">Nada pendiente este mes.</p>`}</section>
    </div>
    <section class="no-imprimir"><h2>Llamadas</h2>${r.ultimas.length ? r.ultimas.map((l) => `
      <div class="llamada"><div><b>${esc(l.cuando)}</b><small>${l.desde ? "+" + esc(l.desde) : "Número oculto"}</small></div>
        <div><span class="tag ${l.urgente ? "canc" : ""}">${esc(l.motivo)}</span> ${resultado(l)}${l.resumen ? `<small>${esc(l.resumen)}</small>` : ""}</div>
        <div class="dur">${duracion(l.segundos)}<small>min</small></div></div>`).join("") : `<p class="vacio">Sin llamadas este mes.</p>`}
      ${r.llamadas > r.ultimas.length ? `<p class="vacio">Se muestran las ${r.ultimas.length} más recientes de ${num(r.llamadas)}.</p>` : ""}</section>`;
}
