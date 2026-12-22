// Llamada simulada: el navegador escucha, Haiku entiende y Sofía contesta con frases ya grabadas.
// Lo que se grabó una vez no vuelve a gastar créditos de voz; cada turno cuesta, como mucho, unos cuantos tokens.
import { FRASES } from "./frases.js";
import { crearTelefonista } from "./telefono.js";

const Reconocer = window.SpeechRecognition || window.webkitSpeechRecognition;
const TOPE = 180; // segundos
// Al cerrar el micrófono, el celular tarda un momento en regresar el volumen normal. Si Sofía empieza antes, se oye bajita y con un clic.
const ASENTAR = /iPhone|iPad|Android/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 450 : 120; // ms
const ESPERAS = ["espere1", "espere2", "espere3"];

export function crearLlamada({ $, el, preguntar, negocio, hoy, alAgendar }) {
  const caja = $("llamada"), estado = $("voz-estado"), boton = $("llamar"), silenciar = $("silenciar");
  const pistas = new Map(); // grabaciones ya descargadas
  let audio = null, sesion = 0, reloj = 0, tono = null, oido = null, sonando = [], mudo = false;
  let salida = null, fondo = null, cerroOido = 0;

  document.querySelector(".onda").append(...Array.from({ length: 27 }, (_, i) => {
    const b = el("i"), a = 0.3 + 0.7 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.31));
    b.style.cssText = `--a:${a.toFixed(2)};--q:${(0.08 + 0.12 * a).toFixed(2)};--d:-${((i * 137) % 600) / 1000}s`;
    return b;
  }));
  const modo = (m) => { for (const x of ["habla", "oye"]) caja.classList.toggle(x, m === x); };
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- Salida ----
  // Una sola salida abierta durante toda la llamada, con un fondo inaudible: si el audio se apaga y se prende en cada frase, se oye.
  function abrirSalida() {
    salida = audio.createGain();
    salida.connect(audio.destination);
    fondo = audio.createBufferSource();
    const b = audio.createBuffer(1, audio.sampleRate, audio.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() - 0.5) * 0.0002;
    fondo.buffer = b; fondo.loop = true;
    fondo.connect(salida); fondo.start();
  }
  function cerrarSalida() {
    if (!salida) return;
    const g = salida, f = fondo, t = audio.currentTime;
    salida = fondo = null;
    // Baja en un instante en vez de cortar en seco.
    g.gain.setValueAtTime(1, t); g.gain.linearRampToValueAtTime(0, t + 0.04);
    setTimeout(() => { f.stop(); g.disconnect(); }, 80);
  }

  // ---- Grabaciones ----
  function pista(id, clave) {
    const ruta = `voz/${FRASES[clave][id] ? clave : "comun"}/${id}.mp3`;
    if (!pistas.has(ruta)) {
      const p = fetch(ruta).then((r) => { if (!r.ok) throw new Error(ruta); return r.arrayBuffer(); }).then((b) => audio.decodeAudioData(b));
      p.catch(() => pistas.delete(ruta));
      pistas.set(ruta, p);
    }
    return pistas.get(ruta);
  }
  // Baja primero lo que se usa al principio y luego el resto, de cuatro en cuatro.
  async function precargar(clave, mia) {
    const ids = [...Object.keys(FRASES[clave]), ...Object.keys(FRASES.comun)];
    for (let i = 0; i < ids.length && mia === sesion; i += 4) await Promise.allSettled(ids.slice(i, i + 4).map((id) => pista(id, clave)));
  }
  async function decir(ids, mia) {
    const partes = (await Promise.allSettled(ids.map((id) => pista(id, negocio().clave)))).filter((r) => r.status === "fulfilled").map((r) => r.value);
    if (mia !== sesion || !partes.length) return;
    const falta = cerroOido + ASENTAR - performance.now();
    if (falta > 0) await dormir(falta);
    if (audio.state !== "running") await Promise.race([audio.resume().catch(() => {}), dormir(1000)]); // el celular lo pausa a veces al usar el micrófono
    if (mia !== sesion) return;
    modo("habla");
    let t = audio.currentTime + 0.04;
    sonando = partes.map((b) => {
      const s = audio.createBufferSource();
      s.buffer = b; s.connect(salida); s.start(t);
      t += b.duration + 0.1;
      return s;
    });
    await new Promise((listo) => { sonando.at(-1).onended = listo; });
    if (mia === sesion) modo("");
  }

  function timbrar() {
    const g = audio.createGain(), o = audio.createOscillator(), t = audio.currentTime;
    o.frequency.value = 425;
    g.gain.value = 0;
    for (const i of [0, 2]) { g.gain.setTargetAtTime(0.07, t + i, 0.02); g.gain.setTargetAtTime(0, t + i + 1, 0.02); }
    o.connect(g).connect(salida);
    o.start(); o.stop(t + 3.2);
    tono = o;
  }

  // ---- Oído ----
  // Regresa lo que dijo la persona, "" si no dijo nada, o null si no hay micrófono.
  function escuchar() {
    return new Promise((listo) => {
      const r = new Reconocer();
      let texto = "", pausa = 0, fallo = false;
      oido = r;
      r.lang = "es-MX"; r.interimResults = true; r.maxAlternatives = 1;
      const limite = setTimeout(() => r.stop(), 12000);
      r.onresult = (e) => {
        texto = Array.from(e.results, (x) => x[0].transcript).join(" ");
        clearTimeout(pausa);
        pausa = setTimeout(() => r.stop(), 1100); // ya terminó de hablar
      };
      r.onerror = (e) => { if (["not-allowed", "service-not-allowed", "audio-capture"].includes(e.error)) fallo = true; };
      r.onend = () => { clearTimeout(limite); clearTimeout(pausa); if (oido === r) oido = null; cerroOido = performance.now(); listo(fallo ? null : texto.trim()); };
      modo("oye");
      try { r.start(); } catch { fallo = true; r.onend(); }
    });
  }

  // ---- Llamada ----
  async function entender(tel, dicho, ultima, mia) {
    const facil = tel.local(dicho);
    if (facil.segura) return facil;
    // Si Haiku tarda, Sofía dice algo mientras, como lo haría una persona.
    let muletilla = null;
    const aviso = setTimeout(() => { muletilla = decir([ESPERAS[Math.floor(Math.random() * ESPERAS.length)]], mia); }, 1300);
    try {
      return tel.deIA(await preguntar("voz", { texto: dicho, estado: tel.estado(), sofia: ultima }, 5000));
    } catch {
      return facil;
    } finally {
      clearTimeout(aviso);
      await muletilla;
    }
  }

  async function llamar() {
    const mia = ++sesion, { clave, ...neg } = negocio(), tel = crearTelefonista(clave, neg, hoy);
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    try { navigator.audioSession.type = "play-and-record"; } catch { /* solo existe en Safari */ }
    audio.resume();
    cerrarSalida(); abrirSalida();
    cerroOido = 0;
    boton.classList.add("colgar");
    boton.setAttribute("aria-label", "Colgar");
    mudo = false; pintarMudo(); silenciar.hidden = false;
    caja.classList.add("activa");
    estado.textContent = "Llamando";
    timbrar();
    const saludo = pista("saludo", clave);
    precargar(clave, mia);
    await Promise.all([dormir(2600), saludo.catch(() => {})]);
    if (mia !== sesion) return;
    tono.stop();

    let s = 0;
    estado.textContent = "0:00";
    reloj = setInterval(() => {
      estado.textContent = `${Math.floor(++s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }, 1000);

    await decir(["saludo"], mia);
    if (!Reconocer) { await decir(["navegador"], mia); return colgar(mia); }
    let ultima = "saludo", callados = 0;
    while (mia === sesion) {
      if (s >= TOPE) { await decir(["tiempo"], mia); return colgar(mia); }
      if (mudo) { modo(""); await dormir(250); continue; }
      const dicho = await escuchar();
      if (mia !== sesion) return;
      if (mudo) continue;
      modo("");
      if (dicho === null) { await decir(["microfono"], mia); return colgar(mia); }
      if (!dicho) {
        if (++callados > 2) { await decir(["corta"], mia); return colgar(mia); }
        if (callados === 2) await decir(["silencio"], mia);
        continue;
      }
      callados = 0;
      const r = tel.aplicar(await entender(tel, dicho, ultima, mia));
      if (mia !== sesion) return;
      if (r.cita || r.cancelada) alAgendar(r.cita);
      ultima = r.clips.at(-1);
      await decir(r.clips, mia);
      if (r.colgar) return colgar(mia);
    }
  }

  function colgar(mia = sesion) {
    if (mia !== sesion) return;
    const estaba = caja.classList.contains("activa");
    sesion++;
    clearInterval(reloj);
    try { tono?.stop(); } catch { /* ya terminó */ }
    if (salida) { cerrarSalida(); const s = sonando; sonando = []; setTimeout(() => s.forEach((x) => { try { x.stop(); } catch { /* ya terminó */ } }), 80); }
    oido?.abort(); oido = null;
    modo("");
    caja.classList.remove("activa");
    boton.classList.remove("colgar");
    boton.setAttribute("aria-label", "Llamar");
    silenciar.hidden = true;
    estado.textContent = estaba ? "Llamada terminada" : "";
  }
  const pintarMudo = () => { silenciar.setAttribute("aria-pressed", String(mudo)); silenciar.setAttribute("aria-label", mudo ? "Activar micrófono" : "Silenciar micrófono"); };

  boton.onclick = () => (caja.classList.contains("activa") ? colgar() : llamar());
  silenciar.onclick = () => { mudo = !mudo; pintarMudo(); if (mudo) oido?.abort(); };
  addEventListener("pagehide", () => colgar());

  return { preparar: () => { colgar(); estado.textContent = ""; } };
}
