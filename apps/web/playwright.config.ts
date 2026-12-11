import { defineConfig, devices } from "@playwright/test";

import { WEB_LOG } from "./e2e/registro-servidor";

/**
 * Pruebas de extremo a extremo: la interfaz compilada, el motor real con su base de datos y,
 * en lugar de Odoo y de Claude, dos sustitutos locales. Nada sale a Internet ni cuesta dinero.
 *
 *   pnpm build && pnpm e2e
 *
 * Necesita un PostgreSQL con una base cuyo nombre termine en «_e2e» (se vacía en cada ejecución).
 */
const WEB_PORT = 3200;
const ENGINE_PORT = 8012;
const AI_PORT = 8098;

// Valores solo para estas pruebas. No son secretos: no abren nada fuera de esta máquina.
const E2E = {
  DATABASE_URL: process.env.E2E_DATABASE_URL ?? "postgresql://postgres@localhost:5433/sentidino_e2e",
  ENGINE_SHARED_SECRET: "secreto-de-e2e",
  CREDENTIALS_ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
  AUTH_SECRET: "secreto-de-sesion-solo-para-e2e-0123456789",
  SETUP_TOKEN: "codigo-de-instalacion-e2e",
  CRON_SECRET: "secreto-de-cron-e2e",
};

export const SETUP_TOKEN = E2E.SETUP_TOKEN;

export default defineConfig({
  testDir: "e2e",
  // Un único recorrido que construye su propio estado paso a paso: va en serie.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    locale: "es-ES",
    timezoneId: "Europe/Madrid",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1360, height: 1000 } } }],
  webServer: [
    {
      command: "node e2e/fake-anthropic.mjs",
      url: `http://127.0.0.1:${AI_PORT}/`,
      env: { PORT: String(AI_PORT) },
      reuseExistingServer: false,
    },
    {
      command: "uv run --frozen python -m tests.e2e_server",
      cwd: "../engine",
      url: `http://127.0.0.1:${ENGINE_PORT}/health`,
      env: {
        PORT: String(ENGINE_PORT),
        DATABASE_URL: E2E.DATABASE_URL,
        ENGINE_SHARED_SECRET: E2E.ENGINE_SHARED_SECRET,
        CREDENTIALS_ENCRYPTION_KEY: E2E.CREDENTIALS_ENCRYPTION_KEY,
      },
      timeout: 120_000,
      reuseExistingServer: false,
    },
    {
      // `next start`, con la salida copiada a un fichero para que el recorrido vea los errores del servidor.
      command: "node e2e/servidor-web.mjs",
      url: `http://127.0.0.1:${WEB_PORT}/login`,
      env: {
        PORT: String(WEB_PORT),
        E2E_WEB_LOG: WEB_LOG,
        DATABASE_URL: E2E.DATABASE_URL,
        AUTH_SECRET: E2E.AUTH_SECRET,
        AUTH_URL: `http://127.0.0.1:${WEB_PORT}`,
        ENGINE_URL: `http://127.0.0.1:${ENGINE_PORT}`,
        ENGINE_SHARED_SECRET: E2E.ENGINE_SHARED_SECRET,
        SETUP_TOKEN: E2E.SETUP_TOKEN,
        CRON_SECRET: E2E.CRON_SECRET,
        ANTHROPIC_API_KEY: "clave-falsa-e2e",
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${AI_PORT}`,
        CLAUDE_MODEL: "claude-sonnet-5-5",
      },
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
