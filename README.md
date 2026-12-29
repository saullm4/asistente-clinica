# Asistente de WhatsApp con IA para clínicas

Contesta a los pacientes 24/7, agenda, reagenda y cancela citas, y manda recordatorios automáticos (24 h y 2 h antes). Incluye un panel para la recepción y un simulador web para probar sin WhatsApp.

## Probarlo en tu computadora (10 minutos)

Necesitas Node.js 20.12 o más nuevo (https://nodejs.org).

```bash
npm install
cp .env.example .env      # en Windows: copy .env.example .env
# abre .env y pega tu ANTHROPIC_API_KEY
npm start
```

- Simulador (chat como paciente): http://localhost:3000/simulador.html
- Panel de la clínica: http://localhost:3000/panel.html (clave en `PANEL_CLAVE`, por defecto `demo123`)

## Adaptarlo a una clínica nueva

Todo lo del negocio está en `config/clinica.json`: nombre, dirección, horario, hora de comida, días cerrados, doctores, servicios con precio y duración, formas de pago, preguntas frecuentes y política de cancelación. Copia el proyecto, edita ese archivo y listo.

## Conectar WhatsApp

1. Crea una app en https://developers.facebook.com con el caso de uso de WhatsApp y usa el número de prueba.
2. Copia el token y el Phone number ID a `WA_TOKEN` y `WA_PHONE_NUMBER_ID` en `.env`.
3. Publica el servidor en internet (Render, Railway o un túnel) y en Meta configura el webhook: URL `https://TU-DOMINIO/webhook`, token de verificación = `WA_VERIFY_TOKEN`, y suscríbete al campo `messages`.

La guía completa paso a paso está en el documento que acompaña este proyecto.

## Archivos

| Archivo | Qué hace |
|---|---|
| `src/server.js` | Servidor web: webhook de WhatsApp, simulador y API del panel |
| `src/ia.js` | Instrucciones y herramientas de la IA (Claude) |
| `src/agenda.js` | Horarios disponibles, agendar, cancelar, reagendar |
| `src/calendario.js` | Mantiene iguales la agenda y Google Calendar (`src/google.js` habla con Google) |
| `src/recordatorios.js` | Revisa cada 30 minutos, de 6:00 a 22:00, y manda recordatorios |
| `src/sms.js` | Manda recordatorios por SMS con SMS Masivos |
| `src/whatsapp.js` | Envío de mensajes por WhatsApp Cloud API |
| `src/llamadas.js` | Lo que la asistente de voz puede hacer con la agenda durante una llamada |
| `src/hotel.js` | Abre la llamada de prueba del hotel con Cartesia |
| `src/telefono.js` | Puente entre Twilio y Cartesia: quita el eco en altavoz |
| `src/eco.js` | Distingue el eco de la asistente de la voz de quien la interrumpe |
| `src/guardia.js` | Calla lo que la asistente se dice a sí misma en inglés, antes de que le suene al paciente |
| `src/corte.js` | Corta a los 6 minutos las llamadas por teléfono |
| `src/registro.js` | Guarda cada llamada al colgar y calcula el reporte del mes |
| `src/acceso.js` | Revisa la clave del panel y frena a quien prueba muchas |
| `src/exportar.js` | Botón **Descargar Excel**: citas y llamadas entre dos fechas (`src/excel.js` arma el archivo) |
| `src/ejemplo.js` | Datos ficticios del panel de muestra (`/panel.html?ejemplo`) |
| `src/hotel-solicitudes.js` | Solicitudes y recados del hotel, y su panel |
| `src/db.js` | Elige dónde se guarda todo: PostgreSQL (`almacen-postgres.js`) o archivo de pruebas (`almacen-archivo.js`) |
| `agente/agente.js` | Arma las instrucciones y herramientas del agente de voz con los datos de `clinica.json` |
| `config/clinica.json` | Datos del negocio |

## Costos de IA

El WhatsApp usa `claude-haiku-5-5` con esfuerzo `low`. Para cambiarlo, pon otro modelo en `CLAUDE_MODEL` (en Render, en Environment). `/salud` dice cuál está activo y el servidor imprime los tokens de cada respuesta.

## Notas para producción

- Sin `DATABASE_URL` las citas van a `data/db.json`, que en Render gratis se borra al reiniciar. Con clientes reales usa siempre la base de datos (abajo).
- En Render gratis el bot se visita solo cada 10 minutos para no dormirse. Eso gasta casi todas las 750 horas gratis del mes, que comparten los servicios web de la cuenta: si agregas otro web service gratis, pon `MANTENER_DESPIERTO=no` o pasa uno a plan de pago. Los sitios estáticos no cuentan.
- Para escribirle a un paciente que no ha escrito en 24 h (recordatorios de citas agendadas hace días), Meta exige una plantilla aprobada: créala en WhatsApp Manager y pon su nombre en `WA_PLANTILLA_RECORDATORIO` (con 3 variables: nombre, servicio, fecha y hora).
- Pon `WA_APP_SECRET` para verificar que los mensajes vienen de Meta, y cambia `PANEL_CLAVE`.

## Recordatorios por SMS

Quien agenda por teléfono casi nunca ha escrito por WhatsApp, y sin plantilla aprobada no se le puede escribir. A esos pacientes se les manda SMS con [SMS Masivos](https://www.smsmasivos.com.mx). También sale por SMS si WhatsApp rechaza el recordatorio.

1. Crea la cuenta, compra saldo y pon la API key en Render como `SMS_CLAVE` (también se acepta `API_SMS`). Con `SMS_PRUEBA=si` se ensaya sin mandar ni gastar.
2. En una cita del panel, presiona **Enviar recordatorio** con tu propio celular. La bitácora dice `(SMS)`.

- **Confirmación:** sale al agendar o cambiar una cita por teléfono o en recepción, y al moverla en Google Calendar.
- **Cancelación:** sale al cancelar por teléfono, en el panel o en Google Calendar. Quien cancela por WhatsApp ya lo tiene en su chat.
- **Recordatorio:** 24 horas antes, con `RECORDATORIOS_MINUTOS=1440`. Si saldría menos de 3 horas después de la confirmación, no se manda. En total son hasta dos SMS por cita, más uno por cada cambio.
- El texto no lleva enlaces ni el servicio, y da el teléfono de `TELEFONO_NUMERO` (o `telefono_humano`) para cambiar la cita.
- "(SMS)" quiere decir que el proveedor lo aceptó; si llegó o no se ve en el panel de SMS Masivos.
- El número de Twilio no sirve para esto: [en México](https://www.twilio.com/en-us/guidelines/mx/sms) solo permite códigos de verificación desde un número normal.

## Base de datos (citas permanentes)

Pon en `DATABASE_URL` la dirección de cualquier PostgreSQL y reinicia: las tablas se crean solas y `/salud` debe decir `"citas":"permanentes"`. No hay que cambiar código.

- **Para pruebas, sin costo:** un proyecto gratis de https://neon.com. Copia su "connection string".
- **Para un cliente:** Render > New > Postgres, plan de 256 MB, en la misma región que el bot; usa su "Internal Database URL". El bot también debe estar en un plan de pago para que no se duerma a media llamada ni deje de mandar recordatorios.
- Una base por cliente.

Con la base puesta: `PANEL_CLAVE` es obligatoria, el simulador público se apaga (`SIMULADOR=si` lo prende) y no se puede borrar todo desde el panel. Si la base no responde al arrancar, el servidor no enciende, para no aceptar citas que se perderían. La propia base impide que dos citas se encimen.

## Citas de la recepción y horarios bloqueados

En el panel, **Nueva cita** y **Cambiar** usan la misma agenda que la asistente: si las dos quieren la misma hora, solo se guarda la primera. Recepción puede usar cualquier hora; si está bloqueada, en la comida o fuera de horario, el panel pide confirmar. Encima de otra cita no deja nunca.

**Bloquear horario** (tabla `cierres`) hace que la asistente no ofrezca ni acepte esas horas. No cancela las citas que ya estaban: las marca. El motivo solo se ve en el panel. Las citas de recepción no cuentan en el reporte del mes, que mide a la asistente.

## Google Calendar

Con `GOOGLE_CLAVE` y `GOOGLE_CALENDARIO_ID`, la agenda y el calendario de la clínica se mantienen iguales:

- **De la agenda a Google:** cada cita (llamada, WhatsApp o recepción) aparece como evento, y se mueve o se borra con ella.
- **De Google a la agenda:** lo que el doctor anote cuenta como ocupado y no se ofrece. Si mueve o borra el evento de una cita, la cita cambia o se cancela y queda en Actividad; **al paciente no se le avisa solo**. Si la mueve encima de otra cita o a una fecha pasada, regresa a su hora.
- Google se lee cada minuto y otra vez justo antes de guardar una cita. Si no responde, se sigue agendando con lo último leído y lo pendiente se manda después; el panel lo avisa.
- Los eventos marcados como **Disponible** no bloquean. Google pone así los de todo el día: para unas vacaciones hay que cambiarlos a **Ocupado** (o **No disponible**).
- Los bloqueos hechos en el panel no se copian a Google. El nombre, el celular y el servicio del paciente sí: comparte ese calendario solo con quien deba verlos.

Para conectarlo:

1. En https://console.cloud.google.com crea un proyecto y activa **Google Calendar API**.
2. En **IAM y administración > Cuentas de servicio** crea una, sin roles. En su pestaña **Claves**: **Agregar clave > Crear clave nueva > JSON**. Si la organización no deja crear claves, usa una cuenta personal de Gmail.
3. En Google Calendar (computadora) crea un calendario para la clínica. En **Configurar y compartir**, compártelo con el correo de la cuenta de servicio y permiso para **hacer cambios y ver todos los detalles**. Copia el **ID del calendario** de la sección "Integrar el calendario".
4. En Render pon `GOOGLE_CALENDARIO_ID` y, en `GOOGLE_CLAVE`, el contenido completo del .json. Al encender, el registro debe decir `[google] calendario conectado` y `/salud`, `"google":true`. Si no, el panel dice qué falta.

## Clave del panel y Excel

`PANEL_CLAVE` puede ser una frase fácil de recordar, con espacios y acentos (por ejemplo, tres palabras y un número). Distingue mayúsculas. Tras 20 claves equivocadas distintas desde una misma conexión, esa conexión espera 15 minutos. Al cambiarla en Render, los paneles abiertos piden la nueva.

**Descargar Excel** baja las citas (por la fecha de la cita, no por el día en que se agendó) y las llamadas, hasta un año por archivo. Pide la misma clave y cada descarga queda en Actividad. En `/panel.html?ejemplo` baja datos ficticios.

## Llamadas (agente de voz de ElevenLabs)

El agente usa seis herramientas, `POST /api/llamadas/…`: `horarios`, `agendar`, `buscar`, `cambiar`, `cancelar` y `recado`. Todas exigen la cabecera `x-clave-llamadas`. La clave completa vive como secreto en ElevenLabs; aquí solo se guarda su huella SHA-256 en `llamadas_clave_sha256` de `clinica.json` (o `LLAMADAS_CLAVE_SHA256`).

Para consultar, cambiar o cancelar una cita hay que llamar desde el número con que se hizo, o decir el nombre completo y uno de estos datos: el celular guardado, el folio o llamar desde el mismo teléfono con que se agendó (`llama_desde`, que en Cartesia escribe la IA y por eso siempre pide también el nombre). Los apellidos se comparan por cómo suenan.

El celular se revisa contra lo que dictó el paciente (`telefono_dictado`): con dígitos de más o de menos no se guarda y se vuelve a pedir. En servicios por pieza, `piezas` multiplica el precio.

Para un cliente nuevo: genera una clave propia, guárdala en ElevenLabs, pon su huella en `clinica.json` y corre `npm run agente -- https://SU-BOT.onrender.com ID_DEL_SECRETO`. Imprime las instrucciones y herramientas listas para el agente. Si cambias precios u horarios en `clinica.json`, vuelve a correrlo y actualiza el agente.

```bash
# clave y huella nuevas
node -e 'const c=require("crypto"),k=c.randomBytes(32).toString("base64url");console.log("clave:",k,"\nhuella:",c.createHash("sha256").update(k).digest("hex"))'
```

### Cartesia

Usa las mismas rutas con una sola herramienta (`agenda_clinica`, URL `/api/llamadas/{accion}`). Su clave va aparte de la de ElevenLabs: Render genera `LLAMADAS_CLAVE_CARTESIA` con el Blueprint (si la pones a mano, mínimo 20 caracteres); copia ese valor de Environment y pégalo como **Bearer token** en la herramienta, en https://play.cartesia.ai/tools. Para quitarle el acceso, cambia el valor.

### Hotel

La Sofía del Nuevo Hotel Alameda es un agente de Cartesia aparte (`HOTEL_AGENTE`) y no toca las citas de la clínica.

- **Solicitudes:** la herramienta `solicitudes_hotel` llama a `POST /api/hotel/solicitudes/{accion}` con `guardar`, `buscar`, `cambiar`, `cancelar` o `recado`. Su clave es `HOTEL_CLAVE`, como **Bearer token**. Se guardan en la tabla `hotel_solicitudes`. Son solicitudes: tarifa y disponibilidad las confirma recepción. Para cambiar o cancelar en otra llamada hay que decir el celular y el nombre completo.
- **Panel:** `/hotel-panel.html`, con `HOTEL_PANEL_CLAVE`. Un cambio o una cancelación regresa la solicitud a "Por atender".
- **Llamada de prueba:** `/hotel.html` llama desde el navegador. Necesita `CARTESIA_API_KEY` y tiene un tope diario (`HOTEL_LLAMADAS_POR_DIA`, 20).

### Límite de duración

- **`/hotel.html`:** corta sola a los 5 minutos (`TOPE` en `public/hotel.js`). El botón Preview de Cartesia no tiene límite.
- **Número de Twilio:** antes de contestar, Cartesia avisa a `POST /api/corte` y el bot le pide a Twilio que limite esa llamada a `LLAMADA_TOPE_SEGUNDOS` (360, 6 minutos). Si Twilio no lo acepta, el bot la cuelga al cumplirse el tiempo.
  1. En Twilio, crea una API key **Standard**. Pon `TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY` y `TWILIO_API_SECRET` en Render. Al encender, el registro debe decir `[corte] Twilio aceptó las claves`; si no, dice cuál está mal.
  2. En https://play.cartesia.ai/webhooks crea un webhook con la URL `https://TU-BOT.onrender.com/api/corte` y pon su secreto en Render como `CARTESIA_WEBHOOK_SECRETO`.
  3. Al final, ponlo en el agente como `initiation_webhook_id`. Si el bot no contesta en 5 segundos la llamada no entra, así que el bot debe estar despierto.
- **Llamadas salientes:** se pone `max_call_duration_minutes` al hacerlas; el aviso previo no trae el identificador de Twilio.

### Llamadas sin eco en altavoz

En altavoz, la voz de la asistente regresa por la línea; Cartesia la toma como si hablara el paciente y ella se corta y repite. `src/telefono.js` pasa el audio por el bot y le manda silencio a Cartesia mientras la asistente habla. Si llega una voz fuerte, `src/eco.js` la reconoce como una interrupción y abre la línea; el eco llega más bajo y no pasa. Quien interrumpe hablando quedito no se oye.

1. En Render pon `CARTESIA_API_KEY`, las tres claves de Twilio de arriba y `TELEFONO_NUMERO` (con lada, `+52...`). Al encender, el bot abre una sesión, cuelga al oír el saludo y el registro debe decir `[telefono] prueba correcta`.
2. Pon `TELEFONO_PUENTE=si`. Si la prueba sale bien, el bot cambia la Voice URL del número en Twilio a `/api/telefono` y deja la de Cartesia como respaldo: por ahí contesta si algo falla antes de empezar o el bot no responde.

Para regresar a como estaba, pon `TELEFONO_PUENTE=no`. Por el puente, los números bloqueados, el tope de 6 minutos y el registro funcionan igual. Si el bot se reinicia (por ejemplo, al publicar cambios), las llamadas en curso se cortan.

### Minutos y reporte del mes

Al colgar, Cartesia avisa a `POST /api/corte` (`call_ended`) y el bot guarda en la tabla `llamadas` el número, la hora, la duración, el motivo, un resumen corto y lo que la asistente no supo contestar. Claude Haiku clasifica la conversación, que no se guarda. El panel muestra los minutos usados y la pestaña **Reporte del mes**, que se puede guardar en PDF.

1. Es el mismo webhook del límite de duración: basta crear uno, con su secreto en `CARTESIA_WEBHOOK_SECRETO`.
2. Ponlo en el agente como `event_webhook_id`. Para solo registrar llamadas no hace falta Twilio ni `initiation_webhook_id`.
3. En `clinica.json`, `agente_cartesia` es el agente cuyas llamadas se guardan (las de otros se ignoran) y `minutos_incluidos`, los minutos del plan.

Cuenta solo llamadas por teléfono: suma los segundos del mes y redondea al minuto siguiente. Las llamadas anteriores a conectar el webhook no aparecen. Para enseñar el panel sin datos de clientes: `/panel.html?ejemplo`.

### Llamadas sospechosas

- **Durante la llamada:** las reglas están en `SEGURIDAD` (`agente/agente.js`). Con amenazas o exigencias de dinero, la asistente dice una frase neutral y cuelga. No da datos del personal.
- **Al colgar:** la misma clasificación del reporte la marca como sospechosa. Aparece arriba en el panel, con número y hora, durante 30 días. No se manda ningún mensaje al dueño.
- **Bloquear:** lo decide una persona desde el panel. A un número bloqueado, `/api/corte` le contesta 403 al aviso previo de Cartesia y la llamada no llega a la asistente. Necesita `initiation_webhook_id`. Si la base no responde en 2 segundos, la llamada entra. Los números ocultos no se pueden bloquear.

## Pruebas

`npm test` enciende el servidor real y prueba las llamadas. Para probar también PostgreSQL: `DATABASE_URL_PRUEBAS=postgres://… npm test` (**borra** lo que haya en esa base).

## Página del negocio (automatsol365.com)

La carpeta `sitio/` es la página pública, en HTML y CSS sin compilar. Se publica en Render como **Static Site** aparte del bot, para que no se duerma: Build Command `echo listo`, Publish Directory `sitio`.

Las demos usan Claude Haiku a través del bot (`src/demo.js`, rutas `/api/demo/chat` y `/api/demo/voz`), con topes por visitante y por día (`DEMO_POR_HORA`, `DEMO_POR_DIA`). Si el servidor está dormido o llega al tope, contestan las reglas locales de `sitio/motor.js` y `sitio/telefono.js`.

La llamada no genera voz en vivo. `sitio/frases.js` tiene todo lo que Sofía sabe decir y cada frase está grabada una sola vez en `sitio/voz/` (ElevenLabs, voz Itzel). El navegador convierte la voz en texto, Haiku solo elige qué contestar y `sitio/telefono.js` arma la respuesta con las grabaciones. Si cambias un texto, vuelve a grabar ese archivo.

Para probar en tu computadora: `DEMO_ORIGENES=http://localhost:8099 npm start` y, en otra terminal, `python3 -m http.server 8099 -d sitio`.
