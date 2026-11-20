import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";

/** Tiempo de trabajo que se pide al motor en cada llamada, y margen para la respuesta. */
export const SYNC_BUDGET_SECONDS = 40;
const SYNC_TIMEOUT_MS = 58_000;

const runSchema = z.object({
  id: z.number(),
  trigger: z.string(),
  status: z.enum(["en_curso", "correcta", "con_avisos", "error"]),
  stage: z.string(),
  stage_label: z.string(),
  progress: z.string().nullable(),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  work_seconds: z.number(),
  invocations: z.number(),
  rows_synced: z.number(),
  rows_deleted: z.number(),
  warnings: z.array(z.string()),
  error: z.string().nullable(),
});

const statusSchema = z.object({
  has_connection: z.boolean(),
  running: z.boolean(),
  reliable: z.boolean(),
  last_success_at: z.string().nullable(),
  interval_hours: z.number(),
  due: z.boolean(),
  current: runSchema.nullable(),
  models: z.array(
    z.object({
      model: z.string(),
      label: z.string(),
      status: z.string(),
      rows: z.number(),
      rows_last_run: z.number(),
      deleted_last_run: z.number(),
      last_change: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
  runs: z.array(runSchema),
  reconciliation: z.object({
    checked_periods: z.number(),
    failed_periods: z.number(),
    checked_at: z.string().nullable(),
    mismatches: z.array(
      z.object({
        company_id: z.number(),
        period: z.string(),
        // Importes como texto: no se convierten a número hasta dibujarlos.
        odoo_debit: z.string(),
        odoo_credit: z.string(),
        mart_debit: z.string(),
        mart_credit: z.string(),
        accounts: z.number(),
      }),
    ),
  }),
});

const resultSchema = z.object({
  ok: z.boolean(),
  done: z.boolean(),
  busy: z.boolean(),
  skipped: z.boolean(),
  error: z
    .object({ code: z.string(), message: z.string(), hint: z.string() })
    .nullable(),
  status: statusSchema,
});

export type SyncRun = z.infer<typeof runSchema>;
export type SyncStatus = z.infer<typeof statusSchema>;
export type SyncResult = z.infer<typeof resultSchema>;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new EngineError(
      "invalid",
      "El motor ha devuelto datos con formato inesperado.",
    );
  }
  return parsed.data;
}

export async function getSyncStatus(tenantId: string): Promise<SyncStatus> {
  return parse(statusSchema, await engineFetch("/sync/status", { tenantId }));
}

/** Pide al motor un tramo de trabajo. Si `done` es false, hay que volver a llamar. */
export async function runSyncStep(
  tenantId: string,
  options: { trigger: "manual" | "programada"; onlyIfDue?: boolean },
): Promise<SyncResult> {
  return parse(
    resultSchema,
    await engineFetch("/sync/run", {
      method: "POST",
      tenantId,
      timeoutMs: SYNC_TIMEOUT_MS,
      body: {
        trigger: options.trigger,
        budget_seconds: SYNC_BUDGET_SECONDS,
        only_if_due: options.onlyIfDue ?? false,
      },
    }),
  );
}

export async function saveSyncSettings(
  tenantId: string,
  intervalHours: number,
): Promise<SyncStatus> {
  return parse(
    statusSchema,
    await engineFetch("/sync/settings", {
      method: "PUT",
      tenantId,
      body: { interval_hours: intervalHours },
    }),
  );
}
