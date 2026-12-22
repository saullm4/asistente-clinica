// Demo de voz. Dos modos:
// - Llamada en vivo con ElevenLabs (gasta crédito de la cuenta; límites en el agente: 2 min, 15 al día, 2 a la vez).
// - Llamada guiada con la voz del navegador (gratis). Es el respaldo si la llamada en vivo falla.

// Pon EN_VIVO en true solo cuando la suscripción de ElevenLabs esté al corriente y la llamada se haya probado.
const EN_VIVO = false;
const AGENTE = "agent_4601madvm0xkffna5jmgyjp3zc9v";
const TOPE = 120;

const Reconocer = window.SpeechRecognition || window.webkitSpeechRecognition;
const sintesis = window.speechSynthesis;

function voz() {
  const v = sintesis?.getVoices() || [];
  const es = v.filter((x) => /^es/i.test(x.lang));
  const nota = (x) => (/es[-_]MX/i.test(x.lang) ? 4 : /es[-_](US|419)/i.test(x.lang) ? 3 : 1) + (/natural|google|online|premium|enhanced|mejorad/i.test(x.name) ? 1.5 : 0);
  return es.sort((a, b) => nota(b) - nota(a))[0];
}
sintesis?.getVoices();

export const paraVoz = (t) => t
  .replace(/\$([\d,]+)/g, (_, n) => `${n.replace(/,/g, "")} pesos`)
  .replace(/(\d{1,2}):(\d{2}) (a|p)\.m\.(?=(\s+[¿¡A-ZÁÉÍÓÚ]|$)?)/g, (_, h, m, x, fin) => {
    const parte = x === "a" ? "de la mañana" : h === "12" ? "del día" : Number(h) < 7 ? "de la tarde" : "de la noche";
    return `${h === "1" ? "una" : h}${m === "30" ? " y media" : m === "00" ? "" : ` ${m}`} ${parte}${fin != null ? "." : ""}`;
  })
  .replace(/\b911\b/g, "nueve once");

export function crearLlamada({ $, el, chips, crear, negocio }) {
  const caja = $("llamada"), dicho = $("dicho");
  let conv = null, vivo = null, reloj = 0, segundos = 0, oido = null, sesion = 0;

  document.querySelector(".onda").append(...Array.from({ length: 27 }, (_, i) => {
    const b = el("i"), a = 0.3 + 0.7 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.31));
    b.style.cssText = `--a:${a.toFixed(2)};--q:${(0.08 + 0.12 * a).toFixed(2)};--d:-${((i * 137) % 600) / 1000}s`;
    return b;
  }));

  const modo = (m) => { caja.classList.toggle("habla", m === "habla"); caja.classList.toggle("oye", m === "oye"); };
  const estado = (t) => { $("voz-estado").textContent = t; };
  const tiempo = () => `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")}`;
  function linea(quien, texto) {
    const p = el("p", quien === "Tú" ? "cliente" : "");
    p.append(el("small", "", quien), texto);
    dicho.append(p);
    dicho.scrollTop = dicho.scrollHeight;
  }

  function decirVoz(texto, luego) {
    const mia = sesion;
    let listo = false;
    const fin = () => { if (listo) return; listo = true; if (mia === sesion) { modo(conv ? "oye" : ""); luego?.(); } };
    const v = voz();
    if (!sintesis || !v) { modo(""); fin(); return; }
    sintesis.cancel();
    const u = new SpeechSynthesisUtterance(paraVoz(texto));
    u.voice = v; u.lang = v.lang; u.rate = 1.03;
    u.onend = u.onerror = fin;
    modo("habla");
    sintesis.speak(u);
    setTimeout(fin, 4000 + texto.length * 110);
  }

  function atender(r) {
    linea("Asistente", r.texto);
    chips($("voz-rapidas"), r.rapidas, cliente);
    decirVoz(r.texto);
  }
  function cliente(texto) {
    if (!conv) return;
    oido?.abort();
    linea("Tú", texto);
    atender(conv.responder(texto));
  }

  function escuchar() {
    if (oido) { oido.stop(); return; }
    sintesis?.cancel();
    const mia = sesion;
    const o = oido = new Reconocer();
    o.lang = "es-MX"; o.interimResults = false; o.maxAlternatives = 1;
    $("hablar").setAttribute("aria-pressed", "true"); $("hablar").textContent = "Te escucho";
    modo("oye");
    o.onresult = (e) => { const t = e.results[0][0].transcript; if (mia === sesion && t) cliente(t); };
    o.onerror = (e) => { if (mia === sesion && e.error !== "aborted") aviso(e.error === "no-speech" ? "No alcancé a oírte. Intenta otra vez o elige una frase." : "No pude usar el micrófono. Elige una frase para seguir."); };
    o.onend = () => { if (oido === o) oido = null; $("hablar").setAttribute("aria-pressed", "false"); $("hablar").textContent = "Hablar"; };
    try { o.start(); } catch { o.onend(); }
  }
  const aviso = (t) => { $("voz-nota").textContent = t; };

  function conectar() {
    segundos = 0;
    estado(`En llamada ${tiempo()}`);
    clearInterval(reloj);
    reloj = setInterval(() => { segundos++; estado(`En llamada ${tiempo()}`); if (segundos >= TOPE + 60) colgar("La demo terminó por tiempo"); }, 1000);
  }
  function guiada() {
    conv = crear();
    conectar();
    $("hablar").hidden = !Reconocer;
    if (!sintesis || !voz()) aviso("Tu navegador no tiene una voz en español, así que verás las respuestas escritas.");
    atender(conv.saludo());
  }

  async function enVivo() {
    const mia = sesion;
    estado("Conectando");
    const { Conversation } = await import("./voz-sdk.js");
    if (mia !== sesion) return;
    const s = await Conversation.startSession({
      agentId: AGENTE,
      connectionType: "webrtc",
      dynamicVariables: { negocio: negocio().nombre },
      onMessage: ({ message, source }) => { if (mia === sesion) linea(source === "user" ? "Tú" : "Asistente", message); },
      onModeChange: ({ mode }) => { if (mia === sesion) modo(mode === "speaking" ? "habla" : "oye"); },
      onDisconnect: () => { if (mia === sesion && vivo) colgar(); },
    });
    if (mia !== sesion) { s.endSession(); return; }
    vivo = s;
    conectar();
  }

  async function llamar() {
    sesion++;
    dicho.replaceChildren();
    $("voz-rapidas").replaceChildren();
    $("llamar").textContent = "Colgar"; $("llamar").classList.add("colgar");
    notaBase();
    if (!EN_VIVO) { guiada(); return; }
    // Safari solo permite hablar después si la síntesis se activa dentro del clic.
    sintesis?.speak(new SpeechSynthesisUtterance(" "));
    const mia = sesion;
    try { await enVivo(); } catch {
      if (mia !== sesion) return;
      aviso("La llamada en vivo no está disponible en este momento. Sigue con la llamada guiada: elige una frase o presiona Hablar.");
      guiada();
    }
  }
  function colgar(motivo) {
    sesion++;
    clearInterval(reloj);
    oido?.abort(); oido = null;
    sintesis?.cancel();
    const s = vivo; vivo = null; conv = null;
    s?.endSession();
    modo("");
    $("voz-rapidas").replaceChildren();
    $("hablar").hidden = true;
    $("llamar").textContent = "Llamar de nuevo"; $("llamar").classList.remove("colgar");
    estado(motivo || `Llamada terminada, ${tiempo()}`);
  }
  function notaBase() {
    aviso(EN_VIVO
      ? "Hablas con un asistente de inteligencia artificial. Tu navegador pedirá permiso para usar el micrófono. La demo dura hasta dos minutos y no guarda el audio."
      : `Llamada guiada con la voz de tu dispositivo.${Reconocer ? " Si presionas Hablar, tu navegador pide permiso para el micrófono y convierte tu voz en texto." : " Elige una frase para contestar."} La voz del servicio instalado es más natural.`);
  }

  $("llamar").onclick = () => (conv || vivo || $("llamar").classList.contains("colgar") ? colgar() : llamar());
  $("hablar").onclick = escuchar;
  addEventListener("pagehide", () => { if (conv || vivo) colgar(); });

  return {
    preparar() {
      if ($("llamar").classList.contains("colgar")) colgar();
      dicho.replaceChildren(el("p", "cliente", "Prueba con: " + negocio().frases.slice(0, 2).map((f) => `«${f}»`).join(" o ")));
      $("llamar").textContent = "Llamar";
      estado("Lista para llamar");
      notaBase();
    },
  };
}
