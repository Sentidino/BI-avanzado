import { readFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Fichero al que `servidor-web.mjs` copia la salida de la interfaz durante el recorrido. */
export const WEB_LOG = join(tmpdir(), "sentidino-e2e-servidor-web.log");

/** Líneas que Next marca con «⨯» en la salida del servidor: un error por línea, con su ruta. */
export function serverErrors(): string[] {
  return readFileSync(WEB_LOG, "utf8")
    .split("\n")
    .filter((line) => line.includes("⨯"));
}

/**
 * Next da una petición por terminada cuando se cierra la conexión, aunque la página siga
 * pintándose, y desde ahí `cookies()` y `headers()` fallan con este mensaje. Cualquier ruta.
 */
export const readsClosedRequest = (line: string): boolean => /inside `after\(\)`/.test(line);

/**
 * Pide una página y corta la conexión `delayMs` después del primer byte, como hace el navegador
 * cuando el usuario se va a otra pantalla antes de que la primera termine de llegar.
 */
export function cutShort(url: string, cookie: string, delayMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { headers: { cookie, accept: "text/html" }, agent: false }, (response) => {
      response.once("data", () => {
        setTimeout(() => {
          request.destroy();
          resolve();
        }, delayMs);
      });
      // Si la página llega entera antes del corte, no hay nada que cortar.
      response.once("end", resolve);
    });
    request.once("error", (error) => (request.destroyed ? resolve() : reject(error)));
  });
}
