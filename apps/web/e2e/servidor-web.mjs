// Arranca la interfaz compilada para el recorrido y copia su salida a un fichero, además de a la
// consola. Así las pruebas pueden mirar qué errores ha escrito el servidor: los hay que no llegan
// al navegador (por ejemplo, los de una petición que se corta a medio pintar).
import { spawn } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { PORT: port, E2E_WEB_LOG: log } = process.env;
if (!port || !log) throw new Error("Faltan PORT o E2E_WEB_LOG: este script lo arranca playwright.config.ts.");

writeFileSync(log, "");
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const server = spawn(process.execPath, [next, "start", "-p", port, "-H", "127.0.0.1"], { stdio: ["ignore", "pipe", "pipe"] });
for (const [source, target] of [[server.stdout, process.stdout], [server.stderr, process.stderr]]) {
  source.on("data", (chunk) => {
    target.write(chunk);
    appendFileSync(log, chunk);
  });
}
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 1));
