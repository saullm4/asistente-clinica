// Pasa el micrófono a PCM de 16 bits y 24 kHz, en trozos de 40 ms.
const SALIDA = 24000, TROZO = 960;
class Microfono extends AudioWorkletProcessor {
  constructor() { super(); this.paso = sampleRate / SALIDA; this.falta = this.paso; this.suma = 0; this.n = 0; this.ultimo = 0; this.trozo = new Int16Array(TROZO); this.i = 0; }
  process([entrada]) {
    for (const x of entrada[0] || []) {
      this.suma += x; this.n++; this.falta--;
      while (this.falta <= 0) {
        if (this.n) this.ultimo = this.suma / this.n;
        this.suma = this.n = 0;
        this.falta += this.paso;
        this.trozo[this.i++] = Math.max(-1, Math.min(1, this.ultimo)) * 32767;
        if (this.i === TROZO) { this.port.postMessage(this.trozo.buffer, [this.trozo.buffer]); this.trozo = new Int16Array(TROZO); this.i = 0; }
      }
    }
    return true;
  }
}
registerProcessor("microfono", Microfono);
