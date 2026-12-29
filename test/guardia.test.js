import test from "node:test";
import assert from "node:assert/strict";
import { Guardia, esNota } from "../src/guardia.js";

// Lo que de verdad dijo en la llamada del 29 de diciembre.
const BUENO = "Para mañana, miércoles treinta de diciembre, tengo lugar a las cinco y media de la tarde, a las seis o a las seis y media. Le diría que a las seis.";
const NOTA = "Wait, the 18:00 is available; 18:30 not listed. Let me fix: options are 17:30 and 18:00. Correct.";
const DESPUES = "Para mañana, miércoles, tengo lugar a las cinco y media o a las seis. ¿Cuál le acomoda?";

test("reconoce las notas en inglés o sobre sí misma", () => {
  for (const t of ["Wait, the 18:00 is available; 18:30 not listed.", "Let me fix: options are 17:30 and 18:00.", "Correct.", "Wait,", "The user wants to cancel the appointment.", "I should offer the first slot.", "Actually, that's not available.", "Déjeme corregir la hora.", "El usuario quiere cancelar."])
    assert.ok(esNota(t), t);
});

test("no confunde lo que sí debe decirse", () => {
  for (const t of `Hola, gracias por llamar a Clínica Dental Sonrisa Plena, le atiende Sofía. ¿En qué le puedo ayudar?
Claro, con gusto. ¿Qué servicio necesita?
Permítame un momento, reviso la agenda
Déjeme ver qué tengo ese día
Disculpe, fue un error mío. ¿Cuál le acomoda?
¿Me da su nombre y apellido, por favor?
Muy bien, Aarón. ¿Registro como contacto el número del que me llama?
Perfecto. Le confirmo: limpieza dental, miércoles treinta de diciembre a las seis de la tarde, a nombre de William Hernández, con el número del que nos llama. El total es de ochocientos pesos. ¿Es correcto?
Listo, ya quedó su cita. El folio es: 9 5 5 7 4 1. Le recomiendo anotarlo. También le enviaremos la confirmación por mensaje de texto. ¿Le ayudo con algo más?
A las dos no podemos, porque de dos a tres es la hora de comida.
Su cita es con la Dra. Mariana López, en Av. Insurgentes Sur 1234.
Sí tenemos. No se preocupe. Con gusto. A la una. Hasta luego.
Muy bien, Will Smith. ¿Me repite su apellido?
No puedo ayudarle con eso. Que tenga buen día.
Muy bien, Saúl. Que tenga buen día, y que le vaya bien en estas fiestas.`.split(/\n|(?<=[.!?]) /)) assert.ok(!esNota(t), t);
});

// Palabra por palabra, como lo manda Cartesia. Regresa lo que se oyó.
function hablar(texto, g = new Guardia()) {
  g.empieza();
  let oido = "", avisos = 0;
  for (const [p] of texto.matchAll(/\s*\S+/g)) { if (g.texto(p)) avisos++; if (!g.callada) oido += p; }
  return { oido, avisos };
}

test("calla la nota y deja lo demás", () => {
  const { oido, avisos } = hablar(`${BUENO}\n\n${NOTA}\n\n${DESPUES}`);
  assert.equal(oido, BUENO + DESPUES.replace("Para", "")); // la primera palabra después de la nota todavía no se distingue
  assert.equal(avisos, 1);
});

test("sin notas suena todo, también en la respuesta que sigue a una nota", () => {
  const g = new Guardia();
  assert.equal(hablar(NOTA, g).oido, "");
  for (const t of [DESPUES, BUENO, "Sí."]) assert.equal(hablar(t, g).oido, t);
});
