import "server-only";

import { query } from "@/lib/db";

import type { Usage } from "./pricing";

/** Preguntas por usuario y día. Se puede cambiar con ASSISTANT_DAILY_LIMIT. */
export function dailyLimit(): number {
  const value = Number(process.env.ASSISTANT_DAILY_LIMIT);
  return Number.isInteger(value) && value > 0 ? value : 50;
}

/** Tope de tokens por conversación (entrada y salida de todos los pasos de una pregunta). */
export function conversationTokenLimit(): number {
  const value = Number(process.env.ASSISTANT_TOKEN_LIMIT);
  return Number.isInteger(value) && value > 0 ? value : 250_000;
}

/** Preguntas que el usuario ha hecho hoy (día de Madrid). */
export async function questionsToday(tenantId: string, userId: string): Promise<number> {
  const rows = await query<{ n: string }>(
    `SELECT count(*) AS n FROM assistant_log
      WHERE tenant_id = $1 AND user_id = $2
        AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Europe/Madrid') AT TIME ZONE 'Europe/Madrid')`,
    [tenantId, userId],
  );
  return Number(rows[0]?.n ?? 0);
}

export type LogEntry = {
  tenantId: string;
  userId: string;
  question: string;
  model: string;
  usage: Usage;
  costUsd: number | null;
  toolCalls: number;
  outcome: "ok" | "sin_verificar" | "rechazada" | "error" | "limite";
  durationMs: number;
};

/** Registro de uso por cliente. Un fallo al escribirlo no tumba la respuesta. */
export async function logQuestion(entry: LogEntry): Promise<void> {
  try {
    await query(
      `INSERT INTO assistant_log (tenant_id, user_id, question, model, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, cost_usd, tool_calls, outcome, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        entry.tenantId,
        entry.userId,
        entry.question.slice(0, 2000),
        entry.model,
        entry.usage.input,
        entry.usage.output,
        entry.usage.cacheRead,
        entry.usage.cacheWrite,
        entry.costUsd === null ? null : entry.costUsd.toFixed(6),
        entry.toolCalls,
        entry.outcome,
        entry.durationMs,
      ],
    );
  } catch (error) {
    console.error("No se pudo escribir en assistant_log:", error instanceof Error ? error.name : error);
  }
}

export type UsageSummary = { preguntas: number; coste: number | null; costeMedio: number | null; tokens: number };

/** Resumen de los últimos 30 días para la pantalla de ajustes. */
export async function usageSummary(tenantId: string): Promise<UsageSummary> {
  const rows = await query<{ n: string; cost: string | null; tokens: string | null }>(
    `SELECT count(*) AS n, sum(cost_usd) AS cost, sum(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens) AS tokens
       FROM assistant_log WHERE tenant_id = $1 AND created_at >= now() - interval '30 days'`,
    [tenantId],
  );
  const preguntas = Number(rows[0]?.n ?? 0);
  const coste = rows[0]?.cost == null ? null : Number(rows[0].cost);
  return { preguntas, coste, costeMedio: coste !== null && preguntas ? coste / preguntas : null, tokens: Number(rows[0]?.tokens ?? 0) };
}
