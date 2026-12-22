// Negocios ficticios de las demos. Horas en minutos desde medianoche.
const h = (hora, min = 0) => hora * 60 + min;

export const NEGOCIOS = {
  clinica: {
    tipo: "Clínica",
    nombre: "Clínica Sonrisa Plena",
    abre: h(9), cierra: h(19), cerrado: 0,
    horario: "Abrimos de lunes a sábado, de 9:00 a.m. a 7:00 p.m. El domingo descansamos.",
    ubicacion: "Estamos en la colonia Del Valle, en Ciudad de México. El edificio tiene estacionamiento.",
    pago: "Puedes pagar en efectivo, con tarjeta o por transferencia.",
    cita: "cita", pregunta: "¿Qué servicio necesitas?",
    servicios: [
      { nombre: "Limpieza dental", dura: 45, precio: "$800", claves: ["limpieza"] },
      { nombre: "Valoración", dura: 30, precio: "$400", claves: ["valoracion", "consulta", "revision", "checar"] },
      { nombre: "Blanqueamiento", dura: 90, precio: "$3,500", claves: ["blanque"] },
    ],
    extras: [
      [/duele|dolor|sangr|hinchad|fiebre|antibiotic|medicina|pastilla|diagnost/, "Siento que tengas esa molestia. No puedo dar indicaciones médicas, pero te puedo pasar con una persona de la clínica o apartarte una valoración. Si es grave, acude a urgencias o llama al 911."],
      [/seguro|aseguradora/, "Damos factura para que la presentes a tu aseguradora."],
    ],
    recursos: ["Dra. López", "Dr. Peña"],
    ocupado: [
      [0, h(9, 30), 60, "Carla"], [0, h(11), 45, "Iván"], [0, h(13), 90, "Rosa"], [0, h(17), 60, "Memo"],
      [1, h(10), 90, "Luis"], [1, h(13), 60, "Nadia"], [1, h(16), 90, "Tere"],
    ],
    frases: ["Quiero una limpieza mañana", "¿Cuánto cuesta el blanqueamiento?", "¿Abren los sábados?"],
  },
  restaurante: {
    tipo: "Restaurante",
    nombre: "Restaurante La Parota",
    abre: h(13), cierra: h(23), cerrado: 1,
    horario: "Abrimos de martes a domingo, de 1:00 p.m. a 11:00 p.m. El lunes descansamos.",
    ubicacion: "Estamos en el centro de Coyoacán, a dos calles del jardín.",
    pago: "Aceptamos efectivo y tarjeta.",
    cita: "reservación", pregunta: "¿Para cuántas personas?",
    personas: 10, dura: 90,
    precios: "La comida corrida cuesta $180, de martes a viernes. En la carta, los platos fuertes van de $160 a $320.",
    extras: [
      [/alergi|gluten|celiac/, "Lo anoto en tu reservación. El equipo de cocina te confirma qué platillos son seguros para ti."],
      [/vegetarian|vegan|menu|carta|platillo|comida corrida/, "Tenemos cocina mexicana, con opciones vegetarianas y menú infantil. La comida corrida cuesta $180, de martes a viernes."],
      [/terraza|afuera/, "Sí hay terraza. Al reservar te asigno el mejor lugar disponible."],
      [/domicilio|para llevar|pedido/, "En esta demo solo tomo reservaciones. Para un pedido te paso con una persona del restaurante."],
    ],
    recursos: ["Mesa 2", "Mesa 5", "Terraza"],
    ocupado: [
      [0, h(13, 30), 90, "Olga, 2"], [0, h(16), 90, "Raúl, 3"], [0, h(20), 90, "Pilar, 4"],
      [1, h(14), 90, "Hugo, 5"], [1, h(19, 30), 90, "Inés, 4"],
      [2, h(15), 90, "Dalia, 6"], [2, h(20, 30), 90, "Beto, 2"],
    ],
    frases: ["Mesa para 4 mañana a las 8", "¿Tienen opciones vegetarianas?", "¿A qué hora cierran?"],
  },
  salon: {
    tipo: "Salón y otros con cita",
    nombre: "Estudio Nácar",
    abre: h(10), cierra: h(20), cerrado: 0,
    horario: "Abrimos de lunes a sábado, de 10:00 a.m. a 8:00 p.m. El domingo descansamos.",
    ubicacion: "Estamos en la colonia Narvarte, en Ciudad de México.",
    pago: "Puedes pagar en efectivo, con tarjeta o por transferencia.",
    cita: "cita", pregunta: "¿Qué te quieres hacer?",
    servicios: [
      { nombre: "Corte de cabello", dura: 45, precio: "$350", claves: ["corte", "cabello", "pelo"] },
      { nombre: "Tinte", dura: 120, precio: "desde $1,200", claves: ["tinte", "color", "mechas"] },
      { nombre: "Manicure", dura: 45, precio: "$280", claves: ["manicur", "unas", "gel"] },
    ],
    extras: [[/producto|marca/, "Esa información te la confirma una persona del estudio. ¿Quieres que te pase con alguien?"]],
    recursos: ["Paola", "Rubén"],
    ocupado: [
      [0, h(10, 30), 60, "Sofi"], [0, h(12), 120, "Lorena"], [0, h(17), 60, "Vale"],
      [1, h(10), 120, "Karla"], [1, h(14), 60, "Diego"], [1, h(18), 60, "Marce"],
    ],
    frases: ["Quiero un corte mañana por la tarde", "¿Cuánto cuesta el tinte?", "¿Me puedes pasar con una persona?"],
  },
};
