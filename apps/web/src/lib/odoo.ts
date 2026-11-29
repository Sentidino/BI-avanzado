import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";

/** La prueba de conexión hace una veintena de llamadas a Odoo: necesita más margen. */
const ODOO_TIMEOUT_MS = 55_000;

const errorSchema = z.object({ code: z.string(), message: z.string(), hint: z.string() });

const summarySchema = z.object({
  api: z.enum(["json2", "jsonrpc"]),
  version: z.string(),
  user_id: z.number(),
  user_name: z.string(),
  user_login: z.string(),
  companies: z.array(
    z.object({ id: z.number(), name: z.string(), currency: z.string().nullable() }),
  ),
  currency: z.string().nullable(),
  modules: z.record(z.string(), z.boolean()),
  missing_permissions: z.array(z.string()),
  warnings: z.array(z.string()),
});

/** Lo que el motor devuelve de la conexión. Nunca incluye la API key. */
const connectionSchema = z.object({
  configured: z.boolean(),
  url: z.string().nullable(),
  database: z.string().nullable(),
  login: z.string().nullable(),
  has_api_key: z.boolean(),
  api_key_last4: z.string().nullable(),
  api: z.string().nullable(),
  odoo_version: z.string().nullable(),
  last_test_at: z.string().nullable(),
  last_test_ok: z.boolean().nullable(),
  summary: summarySchema.nullable(),
  error: errorSchema.nullable(),
});

const resultSchema = z.object({
  ok: z.boolean(),
  saved: z.boolean(),
  summary: summarySchema.nullable(),
  error: errorSchema.nullable(),
  connection: connectionSchema.nullable(),
  /** Se ha cambiado a otro Odoo y se ha borrado la copia del anterior. */
  copia_borrada: z.boolean().default(false),
});

export type OdooError = z.infer<typeof errorSchema>;
export type OdooSummary = z.infer<typeof summarySchema>;
export type OdooConnection = z.infer<typeof connectionSchema>;
export type OdooResult = z.infer<typeof resultSchema>;

export type OdooConnectionInput = {
  url: string;
  database: string;
  login: string;
  /** Vacía: el motor usa la clave ya guardada. */
  apiKey: string;
};

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new EngineError("invalid", "El motor ha devuelto datos con formato inesperado.");
  }
  return parsed.data;
}

function body(input: OdooConnectionInput) {
  return { url: input.url, database: input.database, login: input.login, api_key: input.apiKey };
}

export async function getOdooConnection(tenantId: string): Promise<OdooConnection> {
  return parse(connectionSchema, await engineFetch("/odoo/connection", { tenantId }));
}

export async function testOdooConnection(
  tenantId: string,
  input: OdooConnectionInput,
): Promise<OdooResult> {
  return parse(
    resultSchema,
    await engineFetch("/odoo/connection/test", {
      method: "POST",
      body: body(input),
      tenantId,
      timeoutMs: ODOO_TIMEOUT_MS,
    }),
  );
}

export async function saveOdooConnection(
  tenantId: string,
  input: OdooConnectionInput,
): Promise<OdooResult> {
  return parse(
    resultSchema,
    await engineFetch("/odoo/connection", {
      method: "PUT",
      body: body(input),
      tenantId,
      timeoutMs: ODOO_TIMEOUT_MS,
    }),
  );
}

export async function deleteOdooApiKey(tenantId: string): Promise<OdooConnection> {
  return parse(
    connectionSchema,
    await engineFetch("/odoo/connection/api-key", { method: "DELETE", tenantId }),
  );
}
