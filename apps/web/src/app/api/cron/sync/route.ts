import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import { query } from "@/lib/db";
import { EngineError } from "@/lib/engine";
import { purgeRateLimits } from "@/lib/rate-limit";
import { purgeExpired } from "@/lib/retention";
import { runSyncStep } from "@/lib/sync";

/** La tarea programada puede encadenar varios tramos de trabajo del motor. */
export const maxDuration = 300;
const TIME_LIMIT_MS = 240_000;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const provided = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}

/**
 * Sincronización programada. La invoca Vercel Cron con `Authorization: Bearer CRON_SECRET`.
 * Cada tenant se sincroniza solo si ya le toca según su frecuencia configurada.
 */
export async function GET(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const started = Date.now();
  await purgeRateLimits();
  // Lo que ha superado su plazo de conservación se borra solo.
  const purged = await purgeExpired();
  const tenants = await query<{ id: string }>(
    "SELECT id FROM tenants ORDER BY created_at",
  );
  const results: Record<string, string> = {};

  for (const tenant of tenants) {
    try {
      let outcome = "pendiente";
      while (Date.now() - started < TIME_LIMIT_MS) {
        const result = await runSyncStep(tenant.id, {
          trigger: "programada",
          onlyIfDue: true,
        });
        if (result.skipped) outcome = "no_toca";
        else if (result.busy) outcome = "ocupada";
        else if (!result.ok)
          outcome = `error: ${result.error?.code ?? "desconocido"}`;
        else outcome = result.done ? "terminada" : "en_curso";
        if (result.done || result.busy) break;
      }
      results[tenant.id] = outcome;
    } catch (error) {
      if (!(error instanceof EngineError)) throw error;
      results[tenant.id] = `motor: ${error.kind}`;
    }
  }
  // Lo que no dé tiempo a terminar queda guardado y continúa en la siguiente ejecución.
  return NextResponse.json({
    ok: true,
    seconds: Math.round((Date.now() - started) / 1000),
    results,
    purged,
  });
}
