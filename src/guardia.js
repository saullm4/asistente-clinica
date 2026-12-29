// Que el paciente no oiga lo que la asistente se dice a sí misma. A veces la IA escribe a media respuesta una nota para ella,
// casi siempre en inglés ("Wait, the 18:00 is available..."), y Cartesia la lee en voz alta aunque las instrucciones lo prohíben.
// El texto llega por separado del audio: se busca la nota en el texto, se calcula en qué momento suena y ese pedazo no se manda.
const LETRAS = 18.3; // letras por segundo de su voz, medido en llamadas reales
const PAUSA = 8; // trozos de 20 ms casi sin voz: ahí termina una frase
const ANTES = 1.2, DESPUES = 1.5; // segundos alrededor del cálculo en que se busca esa pausa

const INGLES = new Set(("wait the let let's is are was not available listed options option correct actually so should would could i i'll i'm it it's this that these those "
  + "and or but of for with from to they he's she she's user caller patient says said wants need needs offer first next then now sorry fix check checking time slot slots "
  + "appointment tool because if when which what there my your we you do don't does have has be been just only call calling").split(" "));
// "a", "me", "no", "has", "son" y otras también son español: no cuentan. "ok" lo dice cualquiera.
["has", "do", "so", "or", "he's"].forEach((p) => INGLES.delete(p));
const NOTA = /^(déjeme corregir|me corrijo|corrijo|corrección|nota|pensamiento)\b|\b(el usuario|la herramienta|mis instrucciones)\b/i;

export function esNota(frase) {
  if (NOTA.test(frase.trim())) return true;
  const palabras = frase.toLowerCase().replaceAll("’", "'").match(/[a-záéíóúüñ']+/g) || [];
  const ingles = palabras.filter((p) => INGLES.has(p)).length;
  return ingles > 0 && ingles / palabras.length >= 0.3;
}

// Cuánto "pesa" el texto al hablar: una cifra se lee con varias letras.
const peso = (t) => { let n = 0; for (const c of t) n += c >= "0" && c <= "9" ? 5 : 1; return n; };

const dura = (t) => peso(t) / LETRAS;

// Los pedazos que no deben sonar, en segundos desde que empieza a decir ese texto.
export function pedazos(texto) {
  const r = [];
  let van = 0;
  for (const [frase] of texto.matchAll(/[^.!?\n]*(?:[.!?](?=[^\s.!?])[^.!?\n]*)*[.!?]*\s*/g)) {
    if (!frase) continue;
    const de = van;
    van += dura(frase);
    if (!esNota(frase)) continue;
    if (r.length && r.at(-1)[1] === de) r.at(-1)[1] = van;
    else r.push([de, van]);
  }
  return r;
}

// El reloj es el audio que Cartesia ha mandado en toda la llamada.
export class Guardia {
  #son = 0; #desde = 0; #texto = ""; #previas = []; #notas = []; #quietos = 0; #callada = false;

  // Empieza otra respuesta: suena cuando acabe lo que falta de la anterior.
  empieza() {
    this.#previas = this.#notas.filter(([, a]) => a > this.#son);
    this.#desde = Math.max(this.#son, this.#desde + dura(this.#texto));
    this.#texto = "";
    this.#notas = [...this.#previas];
  }
  // Más texto de lo que está diciendo. Regresa si hay una nota pendiente, para dejarlo en el registro.
  texto(t) {
    this.#texto += t;
    this.#notas = [...this.#previas, ...pedazos(this.#texto).map((p) => p.map((x) => x + this.#desde))].filter(([, a]) => a + DESPUES > this.#son);
    return this.#notas.length > 0;
  }
  // La interrumpieron: lo que faltaba por decir ya no suena.
  callar() { this.#texto = ""; this.#previas = []; this.#notas = []; this.#desde = this.#son; this.#callada = false; }

  // Un trozo de 20 ms de su voz y si trae sonido. Regresa si debe sonar.
  suena(conVoz) {
    this.#son += 0.02;
    this.#quietos = conVoz ? 0 : this.#quietos + 1;
    const [nota] = this.#notas, pausa = this.#quietos >= PAUSA;
    if (!nota) this.#callada = false;
    else if (!this.#callada) this.#callada = this.#son >= nota[0] || (pausa && this.#son >= nota[0] - ANTES);
    else if (this.#son >= nota[1] + DESPUES || (pausa && this.#son >= nota[1] - 0.3)) { this.#callada = false; this.#notas.shift(); }
    return !this.#callada;
  }
}
