// Que el paciente no oiga lo que la asistente se dice a sí misma. A veces la IA escribe a media respuesta una nota para ella,
// casi siempre en inglés ("Wait, the 18:00 is available..."), y Cartesia la lee en voz alta aunque las instrucciones lo prohíben.
// El texto llega por separado del audio: mientras el texto sea una nota, su audio no se le manda al paciente.
const INGLES = new Set(("wait the let let's is are was not available listed options option correct actually so should would could i i'll i'm it it's this that these those "
  + "and or but of for with from to they he's she she's user caller patient says said wants need needs offer first next then now sorry fix check checking time slot slots "
  + "appointment tool because if when which what there my your we you do don't does have has be been just only call calling").split(" "));
// "a", "me", "no", "has", "son" y otras también son español: no cuentan. "ok" lo dice cualquiera.
["has", "do", "so", "or", "he's"].forEach((p) => INGLES.delete(p));
const NOTA = /^(déjeme corregir|me corrijo|corrijo|corrección|nota|pensamiento)\b|\b(el usuario|la herramienta|mis instrucciones)\b/i;

export function esNota(frase) {
  if (NOTA.test(frase.trim())) return true;
  const dichas = frase.toLowerCase().replaceAll("’", "'").match(/[a-záéíóúüñ']+/g) || [];
  const ingles = dichas.filter((p) => INGLES.has(p)).length;
  return ingles > 0 && ingles / dichas.length >= 0.3;
}

const palabras = (frase) => frase.match(/[a-záéíóúüñ']+/gi)?.length || 0;

// Cartesia manda el texto palabra por palabra, conforme lo va diciendo: se juzga la frase que va sonando.
export class Guardia {
  #texto = "";
  callada = false;

  empieza() { this.#texto = ""; this.callada = false; }
  // Lo que acaba de decir. Regresa si en este momento empezó una nota.
  texto(t) {
    this.#texto += t;
    const frase = this.#texto.split(/[.!?]+\s+|\n+/).filter((f) => /\S/.test(f)).at(-1) || "", antes = this.callada;
    if (esNota(frase)) this.callada = true;
    else if (palabras(frase) >= 2) this.callada = false; // con una sola palabra todavía no se sabe si la nota ya acabó
    return this.callada && !antes;
  }
}
