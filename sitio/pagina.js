import { NEGOCIOS } from "./negocios.js";
import { crearConversacion, hora12, nombreDia } from "./motor.js";
import { crearLlamada } from "./voz.js";

const $ = (id) => document.getElementById(id);
const el = (tag, clase, texto) => { const e = document.createElement(tag); if (clase) e.className = clase; if (texto != null) e.textContent = texto; return e; };
const hoy = new Date();
let clave = "clinica", conv, turno = 0;

function chips(caja, textos, alElegir) {
  caja.replaceChildren(...textos.map((t) => { const b = el("button", "", t); b.type = "button"; b.onclick = () => alElegir(t); return b; }));
}

// Chat
const mensajes = $("mensajes");
function burbuja(clase, texto) {
  const p = el("p", clase, texto);
  mensajes.append(p);
  mensajes.scrollTop = mensajes.scrollHeight;
  return p;
}
function mostrar(r) {
  burbuja("de", r.texto);
  if (r.aviso) burbuja("sistema", r.aviso);
  chips($("rapidas"), r.rapidas, decir);
  mensajes.scrollTop = mensajes.scrollHeight;
  if (r.cita || r.cancelada) pintarAgenda(r.cita);
}
function decir(texto) {
  if (!texto.trim() || mensajes.querySelector(".escribe")) return;
  burbuja("yo", texto);
  $("rapidas").replaceChildren();
  const espera = burbuja("de escribe", "");
  espera.append(el("i"), el("i"), el("i"));
  const mio = turno, r = conv.responder(texto);
  setTimeout(() => { if (mio !== turno) return; espera.remove(); mostrar(r); }, 650);
}
$("enviar").onsubmit = (e) => {
  e.preventDefault();
  if (mensajes.querySelector(".escribe")) return;
  decir($("mensaje").value);
  $("mensaje").value = "";
};
$("reiniciar").onclick = () => reiniciarChat();
function reiniciarChat() {
  turno++;
  conv = crearConversacion(NEGOCIOS[clave], hoy);
  mensajes.replaceChildren();
  mostrar(conv.saludo());
  pintarAgenda();
}

// Agenda del día
function pintarAgenda(cita) {
  const n = NEGOCIOS[clave], largo = n.cierra - n.abre, pct = (m) => `${(m / largo) * 100}%`;
  const dia = cita?.dia || conv.diaInicial;
  const horas = el("div", "carril horas"), eje = el("div", "pista");
  for (let m = n.abre; m < n.cierra; m += 120) { const s = el("span", "", hora12(m).replace(":00", "")); s.style.left = pct(m - n.abre); eje.append(s); }
  horas.append(el("div"), eje);
  const carriles = n.recursos.map((nombre, i) => {
    const c = el("div", "carril"), pista = el("div", "pista");
    const poner = (ini, dura, clase, ...lineas) => {
      const b = el("div", `bloque ${clase}`);
      b.style.left = pct(ini - n.abre); b.style.width = `calc(${pct(dura)} - 3px)`;
      b.append(...lineas.map((l) => el("span", "", l)));
      pista.append(b);
      return b;
    };
    n.ocupado.filter(([r]) => r === i).forEach(([, ini, dura, quien]) => poner(ini, dura, "", quien));
    if (cita?.recurso === i) {
      const b = poner(cita.inicio, cita.dura, "nueva", `${cita.nombre}, ${hora12(cita.inicio)}`, cita.que);
      if (cita.inicio + cita.dura > n.cierra - 90) { b.style.left = "auto"; b.style.right = pct(n.cierra - cita.inicio - cita.dura); }
    }
    c.append(el("div", "", nombre), pista);
    return c;
  });
  $("tabla").replaceChildren(horas, ...carriles);
  const cuando = nombreDia(dia, hoy).replace(/^el /, "");
  $("agenda-estado").textContent = cita ? `Nueva ${n.cita}: ${cita.que}, ${cuando}` : `Agenda de ejemplo: ${cuando}`;
  const nueva = $("tabla").querySelector(".nueva"), corre = $("corre");
  if (nueva) corre.scrollLeft = nueva.offsetLeft - 20;
}

// Voz
const llamada = crearLlamada({ $, el, chips, crear: () => crearConversacion(NEGOCIOS[clave], hoy), negocio: () => NEGOCIOS[clave] });

// Selector de negocio, compartido por las dos demos
document.querySelectorAll(".giros").forEach((g) => g.append(...Object.entries(NEGOCIOS).map(([k, n]) => {
  const b = el("button", "", n.tipo); b.type = "button"; b.dataset.giro = k; b.onclick = () => elegir(k); return b;
})));
function elegir(k) {
  clave = k;
  document.querySelectorAll("[data-giro]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.giro === k)));
  $("chat-nombre").textContent = $("voz-nombre").textContent = NEGOCIOS[k].nombre;
  reiniciarChat();
  llamada.preparar();
}
document.querySelectorAll("[data-probar]").forEach((b) => { b.onclick = () => { elegir(b.dataset.probar); $("chat").scrollIntoView({ block: "start" }); }; });
elegir(clave);

// Contacto
const CORREO = "contacto@automatsol365.com";
$("copiar").onclick = async () => {
  try { await navigator.clipboard.writeText(CORREO); $("copiar").textContent = "Correo copiado"; }
  catch { $("copiar").textContent = "No se pudo copiar"; }
  setTimeout(() => { $("copiar").textContent = "Copiar correo"; }, 2500);
};
$("informes").onsubmit = (e) => {
  e.preventDefault();
  const cuerpo = `Hola, soy ${$("inf-nombre").value.trim()}.\nTipo de negocio: ${$("inf-giro").value}\n\n${$("inf-texto").value.trim()}`;
  location.href = `mailto:${CORREO}?subject=${encodeURIComponent("Informes para mi negocio")}&body=${encodeURIComponent(cuerpo)}`;
  $("inf-estado").textContent = `Revisa tu aplicación de correo y presiona Enviar. Si no se abrió, escríbenos a ${CORREO}.`;
};
