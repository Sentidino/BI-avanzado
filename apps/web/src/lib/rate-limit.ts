import "server-only";

import { createHash } from "node:crypto";

import { query } from "@/lib/db";

/**
 * Límite de peticiones por ventana fija, guardado en PostgreSQL: las funciones de Vercel no
 * comparten memoria, así que un contador en proceso no limitaría nada.
 */
export type Limit = { name: string; max: number; windowSeconds: number };

export const LIMITS = {
  /** Intentos de entrada desde una misma IP, acierten o no y sea cual sea el correo. */
  loginIp: { name: "login-ip", max: 30, windowSeconds: 600 },
  /** Intentos sobre un mismo correo, exista o no la cuenta. */
  loginEmail: { name: "login-email", max: 15, windowSeconds: 900 },
  /** La instalación inicial se protege además con SETUP_TOKEN. */
  setupIp: { name: "setup-ip", max: 5, windowSeconds: 3600 },
  /** Tablas de detalle y exportaciones, por usuario. */
  detail: { name: "detalle", max: 120, windowSeconds: 60 },
  /** Cambios de configuración, por usuario. */
  admin: { name: "ajustes", max: 60, windowSeconds: 60 },
} as const satisfies Record<string, Limit>;

/** La clave se guarda en hash: la tabla no contiene IP ni correos. */
export function limitKey(limit: Limit, subject: string): string {
  return createHash("sha256").update(`${limit.name}:${subject.toLowerCase()}`).digest("hex");
}

export type LimitResult = { ok: boolean; remaining: number; retryAfterSeconds: number };

export function evaluate(limit: Limit, hits: number, secondsIntoWindow: number): LimitResult {
  return {
    ok: hits <= limit.max,
    remaining: Math.max(0, limit.max - hits),
    retryAfterSeconds: hits <= limit.max ? 0 : Math.max(1, Math.ceil(limit.windowSeconds - secondsIntoWindow)),
  };
}

/** Cuenta una petición y dice si cabe en el límite. Sin sujeto conocido no se limita. */
export async function consume(limit: Limit, subject: string | null | undefined, run: typeof query = query): Promise<LimitResult> {
  if (!subject) return { ok: true, remaining: limit.max, retryAfterSeconds: 0 };
  const rows = await run<{ hits: number; elapsed: string }>(
    `INSERT INTO rate_limits (key, window_start, hits)
     VALUES ($1, to_timestamp(floor(extract(epoch FROM now()) / $2) * $2), 1)
     ON CONFLICT (key, window_start) DO UPDATE SET hits = rate_limits.hits + 1
     RETURNING hits, extract(epoch FROM now() - window_start)::text AS elapsed`,
    [limitKey(limit, subject), limit.windowSeconds],
  );
  return evaluate(limit, rows[0]?.hits ?? 1, Number(rows[0]?.elapsed ?? 0));
}

/** Borra ventanas caducadas. Lo llama la tarea programada. */
export async function purgeRateLimits(run: typeof query = query): Promise<void> {
  await run("DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'");
}

export const TOO_MANY = "Demasiadas peticiones seguidas. Espera un momento y vuelve a intentarlo.";
