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
| `src/recordatorios.js` | Revisa cada minuto y manda recordatorios |
| `src/whatsapp.js` | Envío de mensajes por WhatsApp Cloud API |
| `src/db.js` | Guarda citas y conversaciones en `data/db.json` |
| `config/clinica.json` | Datos del negocio |

## Costos de IA

Por defecto usa `claude-opus-5-5` con esfuerzo `low`. Para gastar mucho menos por conversación, cambia `CLAUDE_MODEL=claude-haiku-5-5` en `.env` y prueba que la calidad te convenza. El servidor imprime los tokens de cada respuesta para que calcules el costo real.

## Notas para producción

- `data/db.json` vive en el disco del servidor. En Render gratis ese disco se borra al reiniciar: para clientes reales usa un disco persistente o una base de datos.
- Para escribirle a un paciente que no ha escrito en 24 h (recordatorios de citas agendadas hace días), Meta exige una plantilla aprobada: créala en WhatsApp Manager y pon su nombre en `WA_PLANTILLA_RECORDATORIO` (con 3 variables: nombre, servicio, fecha y hora).
- Pon `WA_APP_SECRET` para verificar que los mensajes vienen de Meta, y cambia `PANEL_CLAVE`.

## Página del negocio (automatsol365.com)

La carpeta `sitio/` es la página pública, en HTML y CSS sin compilar. Se publica en Render como **Static Site** aparte del bot, para que no se duerma: Build Command `echo listo`, Publish Directory `sitio`.

Las demos de la página (`sitio/motor.js` y `sitio/voz.js`) funcionan en el navegador y no gastan crédito. La llamada en vivo con ElevenLabs está preparada pero apagada: se activa con `EN_VIVO` en `sitio/voz.js`. `sitio/voz-sdk.js` es `@elevenlabs/client` 1.44.1 (licencia MIT) empaquetado con esbuild.
