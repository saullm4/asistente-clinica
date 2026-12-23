# De dónde vienen estas skills

Claude carga solo las skills de esta carpeta cuando trabaja en este repositorio.

| Skill | Para qué sirve | Origen | Licencia |
|---|---|---|---|
| `frontend-design` | Diseño de páginas web | [anthropics/skills](https://github.com/anthropics/skills) `719bc4d` | Apache 2.0 |
| `theme-factory` | Colores y letras para documentos, presentaciones y páginas | [anthropics/skills](https://github.com/anthropics/skills) `719bc4d` | Apache 2.0 |
| `elevenlabs-text-to-speech` | Convertir texto en voz | [elevenlabs/skills](https://github.com/elevenlabs/skills) `0b96c47` | MIT |
| `elevenlabs-agents` | Asistentes que contestan llamadas | [elevenlabs/skills](https://github.com/elevenlabs/skills) `0b96c47` | MIT |
| `elevenlabs-sound-effects` | Efectos de sonido | [elevenlabs/skills](https://github.com/elevenlabs/skills) `0b96c47` | MIT |
| `elevenlabs-voice-isolator` | Quitar ruido de grabaciones | [elevenlabs/skills](https://github.com/elevenlabs/skills) `0b96c47` | MIT |

Las de Anthropic están sin cambios. A las de ElevenLabs se les puso el prefijo `elevenlabs-`, y en
cada `SKILL.md` se cambió la nota de instalación para usar el conector de la cuenta en lugar de crear
una clave nueva. Al actualizarlas hay que revisar el contenido nuevo y repetir esos dos cambios.
