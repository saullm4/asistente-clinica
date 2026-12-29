// Deja interrumpir a la asistente sin que se escuche a sí misma en altavoz.
// En seis llamadas reales en altavoz, casi todo su eco regresó 14 dB o más por debajo de su voz, y quien la interrumpe llega
// casi igual de fuerte. Por eso, mientras ella suena, la línea va en silencio y se abre solo si llega algo fuerte de verdad.
export const TROZO = 160; // 20 ms en mu-law de 8000 Hz
export const SILENCIO = Buffer.alloc(TROZO, 0xff);
const UMBRAL = -13; // dB respecto a lo más fuerte que ella sonó hace poco; de ahí para arriba es quien llama
const TOPE = -8; // el umbral sube hasta aquí en teléfonos con mucho eco
const COLA = 60; // trozos (1.2 s) en que todavía puede llegar su eco
const REBOTE = 20; // trozos (0.4 s) de cola en que su eco todavía llega fuerte; después suele ser quien ya le está contestando
const SALUDO = 150; // trozos del saludo, que no se interrumpe: sirven para medir el eco de ese teléfono
const ACOMODO = 75; // al inicio el teléfono todavía no ajusta su propio eco: eso no se mide
const VENTANA = 10, BASTAN = 5; // trozos fuertes, de los últimos, para abrir
const PREVIO = 20; // trozos que se recuperan al abrir, para no perder el principio de la palabra ("cancélala" llegaba como "dársela")
const CALLADO = 40; // trozos sin voz fuerte para volver a cerrar
const VOZ = 45; // dB: menos que esto no es voz
const SEGUIDAS = 400; // trozos (8 s): si se abre dos veces en ese tiempo, quizá es eco, y se pone más exigente

const LINEAL = Float64Array.from({ length: 256 }, (_, b) => {
  const u = ~b & 0xff, m = (((u & 15) << 3) + 132) << ((u >> 4) & 7);
  return u & 128 ? 132 - m : m - 132;
});
const nivel = (trozo) => { let s = 0; for (const b of trozo) s += LINEAL[b] ** 2; return 10 * Math.log10(s / trozo.length + 1); };

export const conVoz = (trozo) => nivel(trozo) > VOZ;

export class FiltroEco {
  umbral = UMBRAL;
  #base = UMBRAL; // el umbral que pide este teléfono, sin lo que suben las interrupciones
  abierto = false;
  #ahora = 0; // trozos recibidos de la línea: es el reloj de todo
  #cola = []; // lo que falta por sonar
  #resto = Buffer.alloc(0);
  #suyos = []; // qué tan fuerte sonó ella en cada trozo reciente
  #ultimaVoz = -Infinity; #sonado = 0; #saludo = [];
  #fuertes = []; #previos = []; #sinVoz = 0; #ultimaVez = -Infinity; #deuda = 0;

  // Audio de la asistente que se le acaba de mandar a quien llama.
  hablo(audio) {
    this.#resto = Buffer.concat([this.#resto, audio]);
    while (this.#resto.length >= TROZO) {
      this.#cola.push(nivel(this.#resto.subarray(0, TROZO)));
      this.#resto = this.#resto.subarray(TROZO);
    }
  }
  // Se borró lo que faltaba por sonar.
  callar() { this.#cola = []; this.#resto = Buffer.alloc(0); }
  get sonando() { return this.#cola.length > 0; }

  // Un trozo de la línea. Regresa los trozos que debe oír la asistente.
  oye(trozo) {
    this.#ahora++;
    const suyo = this.#cola.shift() ?? 0, llega = nivel(trozo);
    this.#suyos.push(suyo);
    if (this.#suyos.length > COLA) this.#suyos.shift();
    if (suyo > VOZ) { this.#ultimaVoz = this.#ahora; this.#sonado++; }
    this.#previos.push(trozo);
    if (this.#previos.length > PREVIO) this.#previos.shift();

    const diferencia = llega - Math.max(...this.#suyos);
    if (this.#sonado > ACOMODO && this.#sonado <= SALUDO && llega > VOZ) this.#saludo.push(diferencia);
    if (this.#sonado === SALUDO && this.#saludo.length > 10) {
      const alto = this.#saludo.sort((a, b) => a - b)[Math.floor(this.#saludo.length * 0.95)];
      this.umbral = this.#base = Math.min(TOPE, Math.max(UMBRAL, alto + 3));
      this.#saludo = [];
    }

    const callada = this.#ahora - this.#ultimaVoz;
    if (callada > COLA) { // ella ya no suena: se oye todo, también lo que se empezó a decir justo antes
      const guardado = callada === COLA + 1 && !this.abierto && this.#sonado > SALUDO && this.#previos.some((t) => nivel(t) > VOZ);
      this.#cerrar();
      return guardado ? this.#recuperar() : [trozo];
    }
    const contesta = callada > REBOTE;
    const fuerte = llega > VOZ && diferencia > (contesta ? this.#base - 3 : this.umbral) && this.#sonado > SALUDO;
    if (this.abierto) {
      this.#sinVoz = fuerte ? 0 : this.#sinVoz + 1;
      if (this.#sinVoz < CALLADO) return [trozo];
      this.#cerrar();
    } else {
      this.#fuertes.push(fuerte);
      if (this.#fuertes.length > VENTANA) this.#fuertes.shift();
      if (this.#fuertes.filter(Boolean).length >= BASTAN) {
        if (!contesta) { // contestar pronto no es señal de eco
          if (this.#ahora - this.#ultimaVez < SEGUIDAS) this.umbral = Math.min(TOPE, this.umbral + 3);
          this.#ultimaVez = this.#ahora;
        }
        this.abierto = true;
        return this.#recuperar();
      }
    }
    if (this.#deuda > 0) { this.#deuda--; return []; }
    return [SILENCIO];
  }
  // Lo guardado se manda de golpe; ese tiempo se recupera después mandando menos silencio.
  #recuperar() { this.#deuda += this.#previos.length - 1; return [...this.#previos]; }
  #cerrar() { this.abierto = false; this.#sinVoz = 0; this.#fuertes = []; }
}
