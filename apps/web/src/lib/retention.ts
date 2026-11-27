import "server-only";

import { query } from "@/lib/db";

/**
 * Cuánto se guarda cada registro antes de borrarse solo. Decisión de Sentidiño: 24 meses para
 * la auditoría y las preguntas al asistente; los errores solo sirven para diagnosticar.
 */
export const RETENTION = {
  audit_log: { months: 24, label: "Registro de auditoría" },
  assistant_log: { months: 24, label: "Preguntas al asistente" },
  crm_call_preps: { months: 24, label: "Guiones de llamada preparados con Claude" },
  crm_ai_reports: { months: 24, label: "Lecturas de Claude de los informes comerciales" },
  report_runs: { months: 24, label: "Registro de ejecuciones de informes de BI+" },
  report_narratives: { months: 24, label: "Narrativas de informes de BI+ redactadas con Claude" },
  error_log: { months: 3, label: "Errores del servidor" },
} as const;

export type RetentionTable = keyof typeof RETENTION;

/** Borra lo que ha superado su plazo. Lo llama la tarea programada. */
export async function purgeExpired(run: typeof query = query): Promise<Record<RetentionTable, number>> {
  const result = {} as Record<RetentionTable, number>;
  for (const [table, { months }] of Object.entries(RETENTION) as [RetentionTable, { months: number }][]) {
    // El nombre de la tabla sale de la lista fija de arriba, no de una petición.
    const rows = await run<{ n: string }>(
      `WITH gone AS (DELETE FROM ${table} WHERE created_at < now() - make_interval(months => $1) RETURNING 1)
       SELECT count(*)::text AS n FROM gone`,
      [months],
    );
    result[table] = Number(rows[0]?.n ?? 0);
  }
  return result;
}
