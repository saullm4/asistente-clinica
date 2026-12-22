// Oído de la llamada: convierte en texto lo que dice la persona.
// El micrófono se abre una vez y se queda abierto: en el celular, abrirlo y cerrarlo en cada turno cambia el volumen y hace un clic.
// Como también oye a Sofía por el altavoz, aquí se descarta lo que se escuchó mientras ella hablaba.
import { normal } from "./horarios.js";

const Reconocer = window.SpeechRecognition || window.webkitSpeechRecognition;
export const puedeOir = Boolean(Reconocer);
const palabras = (t) => t.trim().split(/\s+/).filter(Boolean);
const llave = (p) => normal(p).replace(/[^a-z0-9ñ]/g, "");

// Lo que se agregó a la transcripción desde "antes". El navegador a veces corrige palabras ya escritas o empieza de cero.
export function agregado(antes, ahora) {
  const a = palabras(antes), b = palabras(ahora);
  let iguales = 0;
  while (iguales < a.length && iguales < b.length && llave(a[iguales]) === llave(b[iguales])) iguales++;
  return iguales < a.length / 2 ? b : b.slice(Math.max(iguales, a.length));
}

// Quita del principio el final de lo que dijo Sofía, si el altavoz se coló al micrófono.
export function sinEco(nuevas, sofia, reciente) {
  const s = palabras(sofia).map(llave), n = nuevas.map(llave);
  for (let k = Math.min(n.length, s.length); k >= (reciente ? 1 : 3); k--) {
    const cola = s.slice(-k);
    if (cola.filter((p, i) => p === n[i]).length >= k * 0.7) return nuevas.slice(k);
  }
  return nuevas;
}

export function crearOido({ alCerrar }) {
  let r = null, total = "", abrio = 0, turno = null, negado = false, oyo = false, cortos = 0;
  // En Android el navegador cierra el micrófono solo después de cada frase, así que ahí se abre por turnos.
  let porTurnos = /Android/.test(navigator.userAgent);

  function abrir() {
    if (r || negado) return Promise.resolve(!negado);
    return new Promise((listo) => {
      const yo = r = new Reconocer();
      total = ""; abrio = performance.now();
      yo.lang = "es-MX"; yo.interimResults = true; yo.maxAlternatives = 1; yo.continuous = !porTurnos;
      yo.onstart = () => listo(true);
      yo.onresult = (e) => {
        if (r !== yo) return;
        total = Array.from(e.results, (x) => x[0].transcript).join(" ");
        oyo = true;
        turno?.revisar();
      };
      yo.onerror = (e) => { if (["not-allowed", "service-not-allowed", "audio-capture"].includes(e.error)) negado = true; };
      yo.onend = () => {
        listo(!negado);
        if (r !== yo) return;
        r = null; alCerrar();
        cortos = performance.now() - abrio < 1500 && !total ? cortos + 1 : 0;
        if (cortos > 2) porTurnos = true;
        turno?.cerrado();
      };
      try { yo.start(); } catch { negado = true; yo.onend(); }
    });
  }

  function cerrar() {
    const yo = r;
    r = null; turno?.fin("");
    if (yo) { try { yo.abort(); } catch { /* ya terminó */ } alCerrar(); }
  }

  // Regresa lo que dijo la persona, "" si no dijo nada, o null si no hay micrófono.
  function escuchar(sofia) {
    return new Promise((listo) => {
      const desde = performance.now();
      let base = total, texto = "", pausa = 0;
      const este = {
        fin(t) {
          if (turno !== este) return;
          turno = null;
          clearTimeout(limite); clearTimeout(pausa);
          listo(negado ? null : t);
        },
        revisar() {
          const va = performance.now() - desde;
          // Los primeros instantes todavía llegan palabras de Sofía.
          if (r?.continuous && va < 350) { base = total; return; }
          const nuevas = agregado(base, total), t = (r?.continuous ? sinEco(nuevas, sofia, va < 1500) : nuevas).join(" ");
          if (!t || t === texto) return;
          texto = t;
          clearTimeout(pausa);
          pausa = setTimeout(terminar, 1100); // ya terminó de hablar
        },
        // El navegador cerró el micrófono por su cuenta.
        cerrado() {
          if (texto || negado || porTurnos) return este.fin(texto);
          base = "";
          setTimeout(() => { if (turno === este) abrir(); }, 250);
        },
      };
      const terminar = () => {
        if (porTurnos && r) { r.stop(); setTimeout(() => este.fin(texto), 1500); } else este.fin(texto);
      };
      const limite = setTimeout(() => {
        if (!oyo && !porTurnos) { porTurnos = true; cerrar(); } // abierto todo el tiempo no oye: se intenta por turnos
        terminar();
      }, 12000);
      turno = este;
      if (negado) return este.fin("");
      if (!r) { base = ""; abrir(); }
    });
  }

  return {
    // Se abre desde que suena el tono, para que el celular cambie de modo una sola vez y antes de que Sofía hable.
    preparar() { negado = false; cortos = 0; return porTurnos ? Promise.resolve(true) : abrir(); },
    escuchar, cerrar,
  };
}
