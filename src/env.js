// Carga las variables del archivo .env (si existe) usando la función nativa de Node 20.12+.
import fs from "node:fs";
if (fs.existsSync(".env")) process.loadEnvFile(".env");
