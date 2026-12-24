// Llamada en vivo con la asistente del hotel. Se corta sola al llegar a TOPE, diga lo que diga la conversación.
const TOPE = 5 * 60, META = 4 * 60, AVISO = TOPE - 15; // segundos
const HZ = 24000;
const boton = document.getElementById("llamar"), estado = document.getElementById("estado"), reloj = document.getElementById("reloj"), avance = document.getElementById("avance");
let actual = null;

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, "0")}`;
const aBase64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
function pintar(s) {
  reloj.textContent = mmss(Math.min(s, TOPE));
  avance.style.width = `${Math.min(100, (s / TOPE) * 100)}%`;
  document.body.classList.toggle("tarde", s >= META);
}

function crearLlamada() {
  const audio = new (window.AudioContext || window.webkitAudioContext)();
  const sonando = new Set();
  let ws = null, micro = null, inicio = 0, cola = 0, tic = 0, viva = true, avisada = false;

  const llevo = () => (inicio ? (performance.now() - inicio) / 1000 : 0);
  function revisar() {
    if (!viva || !inicio) return;
    const s = llevo();
    pintar(s);
    if (s >= AVISO && !avisada) { avisada = true; estado.textContent = "La llamada está por terminar"; }
    if (s >= TOPE) terminar("Se cumplieron los 5 minutos y la llamada se cortó");
  }
  function callar() { for (const f of sonando) f.stop(); sonando.clear(); cola = 0; }
  function sonar(b64) {
    const crudo = atob(b64), n = crudo.length >> 1;
    if (!n) return;
    const b = audio.createBuffer(1, n, HZ), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (((crudo.charCodeAt(2 * i) | (crudo.charCodeAt(2 * i + 1) << 8)) << 16) >> 16) / 32768;
    const f = audio.createBufferSource();
    f.buffer = b; f.connect(audio.destination);
    cola = Math.max(cola, audio.currentTime + 0.06);
    f.start(cola); cola += b.duration;
    sonando.add(f); f.onended = () => sonando.delete(f);
  }

  function terminar(mensaje) {
    if (!viva) return;
    viva = false;
    clearInterval(tic);
    callar();
    micro?.getTracks().forEach((t) => t.stop());
    if (ws && ws.readyState < 2) ws.close(1000, "fin");
    audio.close();
    actual = null;
    document.body.classList.remove("activa");
    boton.textContent = "Llamar";
    estado.textContent = mensaje;
  }

  async function iniciar() {
    document.body.classList.add("activa");
    boton.textContent = "Colgar";
    pintar(0);
    estado.textContent = "Permite el micrófono para hablar";
    audio.resume();
    try {
      micro = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch { return terminar("No pude usar el micrófono. Dale permiso en el navegador e intenta otra vez."); }
    if (!viva) return micro.getTracks().forEach((t) => t.stop());
    estado.textContent = "Llamando…";
    let sesion;
    try {
      await audio.audioWorklet.addModule("hotel-microfono.js");
      const r = await fetch("/api/hotel/llamada", { method: "POST" });
      sesion = await r.json();
      if (!r.ok) return terminar(sesion.error);
    } catch { return terminar("No se pudo conectar la llamada. Intenta otra vez."); }
    if (!viva) return;

    ws = new WebSocket(sesion.url);
    ws.onopen = () => ws.send(JSON.stringify({ type: "session_create", audio: { input_format: "pcm_24000", output_delivery: "speaking_pace" }, continuous_input: true }));
    ws.onmessage = (m) => {
      if (!viva) return;
      const e = JSON.parse(m.data);
      if (e.type === "session_ready" && !inicio) {
        inicio = performance.now();
        estado.textContent = "En llamada con Sofía";
        tic = setInterval(revisar, 250);
        const oido = new AudioWorkletNode(audio, "microfono", { numberOfOutputs: 0 });
        // También se revisa el tiempo con cada trozo de audio, por si el navegador frena el reloj en segundo plano.
        oido.port.onmessage = ({ data }) => { revisar(); if (viva && ws.readyState === 1) ws.send(JSON.stringify({ type: "audio_input", audio: aBase64(data) })); };
        audio.createMediaStreamSource(micro).connect(oido);
      } else if (e.type === "audio_output") sonar(e.audio);
      else if (e.type === "audio_output_clear") callar();
      else if (e.type === "error") console.error("[llamada]", e.code, e.message);
    };
    ws.onclose = () => {
      if (!viva) return;
      if (!inicio) return terminar("No se pudo conectar la llamada. Intenta otra vez.");
      // Sofía colgó: se deja terminar la despedida que ya venía en camino.
      setTimeout(() => terminar(`Llamada terminada, duró ${mmss(llevo())}`), Math.max(0, cola - audio.currentTime) * 1000);
    };
  }
  return { iniciar, colgar: () => terminar(inicio ? `Llamada terminada, duró ${mmss(llevo())}` : "Llamada cancelada") };
}

boton.onclick = () => {
  if (actual) return actual.colgar();
  actual = crearLlamada();
  actual.iniciar();
};
addEventListener("pagehide", () => actual?.colgar());
