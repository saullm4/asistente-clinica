import test from "node:test";
import assert from "node:assert/strict";
import { Guardia, esNota, pedazos } from "../src/guardia.js";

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

// Voz de mentira: suena `ritmo` letras por segundo, con una pausa de 0.3 s entre frases. Regresa qué letras se oyeron.
function hablar(texto, ritmo, g = new Guardia(), { adelanto = Infinity } = {}) {
  g.empieza();
  let llego = 0, oido = "";
  const manda = (hasta) => { hasta = Math.min(texto.length, hasta); if (hasta > llego) g.texto(texto.slice(llego, hasta)); llego = Math.max(llego, hasta); };
  manda(adelanto);
  let debe = 0;
  for (let i = 0; i < texto.length; i++) {
    manda(i + adelanto);
    debe += (/\d/.test(texto[i]) ? 5 : 1) / ritmo;
    let si = true;
    for (; debe >= 0.02; debe -= 0.02) si = g.suena(true);
    if (si) oido += texto[i];
    if (/[.?!]\s/.test(texto.slice(i, i + 2))) for (let k = 0; k < 15; k++) g.suena(false);
  }
  return oido;
}

test("calla la nota y deja lo demás, aunque hable más rápido o más lento", () => {
  for (const ritmo of [17, 18.3, 20]) for (const adelanto of [Infinity, 60]) {
    const oido = hablar(`${BUENO}\n\n${NOTA}\n\n${DESPUES}`, ritmo, undefined, { adelanto });
    assert.ok(!/Wait|available|Let me|options/.test(oido), `${ritmo}: ${oido}`);
    assert.match(oido, /cinco y media de la tarde, a las seis o a las seis y media/);
    assert.match(oido, /a las seis\. ¿Cuál le acomoda\?$/);
  }
});

test("sin notas suena todo, también después de una que se calló", () => {
  const g = new Guardia();
  assert.equal(hablar(BUENO, 18, g), BUENO);
  hablar(NOTA, 18, g);
  g.callar();
  assert.equal(hablar(DESPUES, 18, g), DESPUES);
  assert.equal(hablar(BUENO, 18, g), BUENO);
  assert.deepEqual(pedazos(BUENO), []);
});
