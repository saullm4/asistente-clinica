// Todo lo que Sofía sabe decir por teléfono. Cada frase se grabó una sola vez (sitio/voz/<grupo>/<id>.mp3).
// Si cambias un texto aquí, hay que volver a grabar solo ese archivo.
// Las frases con `re` contestan preguntas: Haiku las elige por su texto y `re` es el respaldo sin red.
import { DIAS } from "./horarios.js";

const HORAS = ["", "la una", "las dos", "las tres", "las cuatro", "las cinco", "las seis", "las siete", "las ocho", "las nueve", "las diez", "las once", "las doce"];
export function horaHablada(m) {
  const h = Math.floor(m / 60), parte = h < 12 ? "de la mañana" : h === 12 ? "del día" : h < 19 ? "de la tarde" : "de la noche";
  return `a ${HORAS[h % 12 || 12]}${m % 60 ? " y media" : ""} ${parte}`;
}
const mayus = (t) => t[0].toUpperCase() + t.slice(1);
const NUMEROS = ["", "una persona", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez"];

const comun = {
  dia: "¿Qué día le gustaría?",
  otro_dia: "¿Prefiere que busquemos otro día, u otra hora?",
  hoy_lleno: "Para hoy ya no me quedan lugares. ¿Qué otro día le acomoda?",
  lejos: "Por ahora solo tengo abierta la agenda de los próximos siete días. ¿Qué día le acomoda?",
  tengo: "Ese día tengo lugar,",
  o_bien: "o bien,",
  cual: "¿Cuál le queda mejor?",
  ocupada: "A esa hora ya no tengo lugar.",
  fuera: "A esa hora no alcanzo a atenderle.",
  nombre: "Perfecto, ese horario está libre. ¿A nombre de quién lo aparto?",
  solo_nombre: "¿Me regala su nombre, por favor?",
  recordatorio: "Le mandamos un recordatorio antes. ¿Le puedo ayudar en algo más?",
  cambiar: "Claro que sí, lo cambiamos.",
  cancelada: "Listo, ya quedó cancelado. ¿Le puedo ayudar en algo más?",
  sin_apartar: "No se preocupe, no aparté nada. ¿Le puedo ayudar en algo más?",
  sin_cita: "No encuentro ningún lugar apartado en esta llamada. ¿Quiere que le aparte uno?",
  persona: "Con mucho gusto. Le aviso al equipo, para que una persona le regrese la llamada. ¿Algo más en lo que le ayude?",
  digame: "Claro, dígame.",
  algo_mas: "¿Le puedo ayudar en algo más?",
  repita: "Perdón, no le escuché bien. ¿Me lo repite, por favor?",
  repita2: "Disculpe, no le entendí. Puede preguntarme por precios y horarios, o pedirme que le aparte un lugar.",
  silencio: "¿Bueno? ¿Sigue en la línea?",
  corta: "Parece que se cortó la llamada. Aquí estoy cuando guste volver a marcar. Hasta luego.",
  tiempo: "Me tengo que despedir, porque ya terminó el tiempo de la llamada de prueba. Muchas gracias por marcar. Hasta luego.",
  espere1: "Claro, permítame.",
  espere2: "Mm, déjeme revisar.",
  espere3: "Un momento, por favor.",
  microfono: "No logro escucharle. Permita el uso del micrófono en su navegador, y vuelva a marcarme, por favor.",
  navegador: "Por aquí no puedo escucharle. Para platicar conmigo, abra esta página en Chrome o en Safari, y vuelva a marcarme.",
  de_nada: "Con mucho gusto.",
  no_se: "Ese dato no lo tengo a la mano. Le aviso al equipo, para que se lo confirme una persona.",
  otro_tema: "Con eso no le puedo ayudar, pero con gusto le atiendo en lo que necesite de aquí.",
};
comun.para_manana = "Para mañana, tengo lugar,";
comun.quedo_manana = "Listo. Ya quedó apartado, para mañana,";
DIAS.forEach((d, i) => { comun[`para_${i}`] = `Para el ${d}, tengo lugar,`; comun[`quedo_${i}`] = `Listo. Ya quedó apartado, para el ${d},`; });
for (let m = 540; m <= 1290; m += 30) { comun[`m${m}`] = `${mayus(horaHablada(m))},`; comun[`f${m}`] = `${mayus(horaHablada(m))}.`; }

const iaRe = /robot|grabacion|persona real|eres real|es real|inteligencia|maquina/;
const tema = (texto, re) => ({ texto, re });

const clinica = {
  saludo: "¡Hola! Gracias por llamar a Clínica Sonrisa Plena. Le atiende Sofía, su asistente virtual. ¿En qué le puedo ayudar?",
  pregunta: "¿Qué servicio necesita? Tenemos limpieza dental, valoración, y blanqueamiento.",
  servicio0: "Claro, una limpieza dental.",
  servicio1: "Claro, una valoración.",
  servicio2: "Claro, un blanqueamiento.",
  ofrecer: "¿Le aparto una cita?",
  cerrado: "El domingo no abrimos. ¿Qué otro día le acomoda?",
  adios: "Gracias por llamar a Clínica Sonrisa Plena. Que tenga excelente día.",
  precio0: tema("La limpieza dental cuesta ochocientos pesos, y dura cuarenta y cinco minutos."),
  precio1: tema("La valoración cuesta cuatrocientos pesos, y dura media hora."),
  precio2: tema("El blanqueamiento cuesta tres mil quinientos pesos, y dura hora y media."),
  precios: tema("La limpieza cuesta ochocientos pesos, la valoración, cuatrocientos, y el blanqueamiento, tres mil quinientos."),
  horario: tema("Abrimos de lunes a sábado, de nueve de la mañana a siete de la noche. El domingo descansamos.", /horario|abren|cierran|abierto|que hora/),
  ubicacion: tema("Estamos en la colonia Del Valle, en la Ciudad de México. El edificio tiene estacionamiento.", /donde|ubicacion|direccion|estacionamiento|llegar/),
  pago: tema("Puede pagar en efectivo, con tarjeta, o por transferencia.", /tarjeta|efectivo|pago|pagar|transferencia/),
  seguro: tema("Le damos factura, para que la presente a su aseguradora.", /seguro|aseguradora|factura/),
  molestia: tema("Siento mucho la molestia. No puedo darle indicaciones médicas, pero sí apartarle una valoración. Si el dolor es muy fuerte, o hay sangrado o fiebre, acuda a urgencias.", /duele|dolor|sangr|hinchad|fiebre|antibiotic|medicina|pastilla|diagnost/),
  otros: tema("Para cualquier otro tratamiento, primero hacemos una valoración. Ahí el doctor le explica las opciones y el costo.", /ortodon|bracket|resina|empaste|muela|extraccion|implante|corona|caries/),
  doctores: tema("Le puede atender la doctora López, o el doctor Peña, según el horario.", /doctor|dentista|quien atiende/),
  ia: tema("Soy una asistente virtual, con inteligencia artificial. Si lo prefiere, le pido a una persona de la clínica que le llame.", iaRe),
};
const restaurante = {
  saludo: "¡Hola! Gracias por llamar a La Parota. Le atiende Sofía, su asistente virtual. ¿En qué le puedo ayudar?",
  pregunta: "¿Para cuántas personas sería la mesa?",
  ofrecer: "¿Le reservo una mesa?",
  cerrado: "El lunes no abrimos. ¿Qué otro día le acomoda?",
  grupo: "Para más de diez personas le atiende alguien del equipo, y ya le avisé. ¿Le aparto mientras una mesa más chica?",
  adios: "Gracias por llamar a La Parota. Aquí le esperamos.",
  precios: tema("La comida corrida cuesta ciento ochenta pesos, de martes a viernes. En la carta, los platos fuertes van de ciento sesenta a trescientos veinte.", /cuanto|precio|cuesta|costo|comida corrida/),
  horario: tema("Abrimos de martes a domingo, de una de la tarde a once de la noche. El lunes descansamos.", /horario|abren|cierran|abierto|que hora/),
  ubicacion: tema("Estamos en el centro de Coyoacán, a dos calles del jardín.", /donde|ubicacion|direccion|llegar/),
  pago: tema("Aceptamos efectivo y tarjeta.", /tarjeta|efectivo|pago|pagar/),
  menu: tema("Tenemos cocina mexicana, con opciones vegetarianas y menú infantil.", /vegetarian|vegan|menu|carta|platillo|que tienen/),
  alergia: tema("Lo anoto en su reservación, y el equipo de cocina le confirma qué platillos son seguros para usted.", /alergi|gluten|celiac/),
  terraza: tema("Sí tenemos terraza. Al reservar, le asigno el mejor lugar disponible.", /terraza|afuera|aire libre/),
  pedidos: tema("Por este medio solo tomo reservaciones. Para un pedido, le aviso a una persona del restaurante.", /domicilio|para llevar|pedido/),
  ia: tema("Soy una asistente virtual, con inteligencia artificial. Si lo prefiere, le pido a una persona del restaurante que le llame.", iaRe),
};
for (let n = 1; n <= 10; n++) restaurante[`mesa${n}`] = `Claro, mesa para ${NUMEROS[n]}.`;
const salon = {
  saludo: "¡Hola! Gracias por llamar a Estudio Nácar. Le atiende Sofía, su asistente virtual. ¿En qué le puedo ayudar?",
  pregunta: "¿Qué le gustaría hacerse? Tenemos corte, tinte, y manicure.",
  servicio0: "Claro, un corte de cabello.",
  servicio1: "Claro, un tinte.",
  servicio2: "Claro, manicure.",
  ofrecer: "¿Le aparto una cita?",
  cerrado: "El domingo no abrimos. ¿Qué otro día le acomoda?",
  adios: "Gracias por llamar a Estudio Nácar. Que tenga bonito día.",
  precio0: tema("El corte de cabello cuesta trescientos cincuenta pesos, y dura cuarenta y cinco minutos."),
  precio1: tema("El tinte cuesta desde mil doscientos pesos, y dura unas dos horas."),
  precio2: tema("El manicure cuesta doscientos ochenta pesos, y dura cuarenta y cinco minutos."),
  precios: tema("El corte cuesta trescientos cincuenta pesos, el tinte, desde mil doscientos, y el manicure, doscientos ochenta."),
  horario: tema("Abrimos de lunes a sábado, de diez de la mañana a ocho de la noche. El domingo descansamos.", /horario|abren|cierran|abierto|que hora/),
  ubicacion: tema("Estamos en la colonia Narvarte, en la Ciudad de México.", /donde|ubicacion|direccion|llegar/),
  pago: tema("Puede pagar en efectivo, con tarjeta, o por transferencia.", /tarjeta|efectivo|pago|pagar|transferencia/),
  estilistas: tema("Le puede atender Paola o Rubén, según el horario.", /paola|ruben|estilista|quien atiende/),
  ia: tema("Soy una asistente virtual, con inteligencia artificial. Si lo prefiere, le pido a una persona del estudio que le llame.", iaRe),
};

export const FRASES = { comun, clinica, restaurante, salon };
export const textoDe = (f) => (typeof f === "string" ? f : f.texto);
export const temasDe = (clave) => Object.entries(FRASES[clave]).filter(([, f]) => f.texto);
