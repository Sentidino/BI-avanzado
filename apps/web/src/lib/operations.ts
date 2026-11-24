import "server-only";

import { query } from "@/lib/db";

/** Lo que Sentidiño necesita ver de un despliegue para saber si funciona y cuánto cuesta. */

export type SyncRow = {
  id: number;
  disparo: string;
  estado: string;
  inicio: string;
  fin: string | null;
  segundos: number;
  filas: number;
  error: string | null;
};

export async function recentSyncs(tenantId: string, limit = 10): Promise<SyncRow[]> {
  const rows = await query<{
    id: string;
    trigger: string;
    status: string;
    started_at: Date;
    finished_at: Date | null;
    work_seconds: string;
    rows_synced: string;
    error: string | null;
  }>(
    `SELECT id::text, trigger, status, started_at, finished_at, work_seconds::text, rows_synced::text, error
       FROM sync_runs WHERE tenant_id = $1 ORDER BY started_at DESC LIMIT $2`,
    [tenantId, limit],
  );
  return rows.map((row) => ({
    id: Number(row.id),
    disparo: row.trigger,
    estado: row.status,
    inicio: row.started_at.toISOString(),
    fin: row.finished_at?.toISOString() ?? null,
    segundos: Number(row.work_seconds),
    filas: Number(row.rows_synced),
    error: row.error,
  }));
}

export type SyncHealth = { ejecuciones: number; correctas: number; mediaSegundos: number | null; maxSegundos: number | null; descuadres: number };

/** Sincronizaciones de los últimos 30 días y meses que no cuadran con Odoo. */
export async function syncHealth(tenantId: string): Promise<SyncHealth> {
  const [runs, recon] = await Promise.all([
    query<{ n: string; ok: string; avg: string | null; max: string | null }>(
      `SELECT count(*)::text AS n,
              count(*) FILTER (WHERE status IN ('correcta', 'con_avisos'))::text AS ok,
              avg(work_seconds) FILTER (WHERE finished_at IS NOT NULL)::text AS avg,
              max(work_seconds)::text AS max
         FROM sync_runs WHERE tenant_id = $1 AND started_at >= now() - interval '30 days'`,
      [tenantId],
    ),
    query<{ n: string }>("SELECT count(*)::text AS n FROM reconciliations WHERE tenant_id = $1 AND NOT ok", [tenantId]),
  ]);
  const row = runs[0];
  return {
    ejecuciones: Number(row?.n ?? 0),
    correctas: Number(row?.ok ?? 0),
    mediaSegundos: row?.avg == null ? null : Number(row.avg),
    maxSegundos: row?.max == null ? null : Number(row.max),
    descuadres: Number(recon[0]?.n ?? 0),
  };
}

export type ErrorGroup = { origen: string; tipo: string; lugar: string; veces: number; ultima: string };

/** Errores de los últimos 7 días agrupados por tipo y lugar. Incluye los sin cliente (antes de entrar). */
export async function recentErrors(tenantId: string): Promise<ErrorGroup[]> {
  const rows = await query<{ source: string; kind: string; place: string; n: string; last: Date }>(
    `SELECT source, kind, place, count(*)::text AS n, max(created_at) AS last
       FROM error_log
      WHERE (tenant_id = $1 OR tenant_id IS NULL) AND created_at >= now() - interval '7 days'
      GROUP BY 1, 2, 3 ORDER BY max(created_at) DESC LIMIT 30`,
    [tenantId],
  );
  return rows.map((row) => ({ origen: row.source, tipo: row.kind, lugar: row.place, veces: Number(row.n), ultima: row.last.toISOString() }));
}

export type AiCost = {
  mes: { preguntas: number; coste: number };
  mesAnterior: { preguntas: number; coste: number };
  porUsuario: { nombre: string; preguntas: number; coste: number }[];
  porResultado: { resultado: string; preguntas: number }[];
};

/** Coste de IA del cliente: mes en curso, mes anterior y reparto por usuario. Importes en dólares. */
export async function aiCost(tenantId: string): Promise<AiCost> {
  const month = `date_trunc('month', now() AT TIME ZONE 'Europe/Madrid') AT TIME ZONE 'Europe/Madrid'`;
  const [months, users, outcomes] = await Promise.all([
    query<{ current: boolean; n: string; cost: string | null }>(
      `SELECT created_at >= ${month} AS current, count(*)::text AS n, sum(cost_usd)::text AS cost
         FROM assistant_log
        WHERE tenant_id = $1 AND created_at >= ${month} - interval '1 month'
        GROUP BY 1`,
      [tenantId],
    ),
    query<{ name: string | null; n: string; cost: string | null }>(
      `SELECT u.name, count(*)::text AS n, sum(a.cost_usd)::text AS cost
         FROM assistant_log a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
        WHERE a.tenant_id = $1 AND a.created_at >= ${month}
        GROUP BY u.name ORDER BY sum(a.cost_usd) DESC NULLS LAST LIMIT 8`,
      [tenantId],
    ),
    query<{ outcome: string; n: string }>(
      `SELECT outcome, count(*)::text AS n FROM assistant_log
        WHERE tenant_id = $1 AND created_at >= ${month} GROUP BY 1 ORDER BY 2 DESC`,
      [tenantId],
    ),
  ]);
  const pick = (current: boolean) => {
    const row = months.find((item) => item.current === current);
    return { preguntas: Number(row?.n ?? 0), coste: Number(row?.cost ?? 0) };
  };
  return {
    mes: pick(true),
    mesAnterior: pick(false),
    porUsuario: users.map((row) => ({ nombre: row.name ?? "Usuario borrado", preguntas: Number(row.n), coste: Number(row.cost ?? 0) })),
    porResultado: outcomes.map((row) => ({ resultado: row.outcome, preguntas: Number(row.n) })),
  };
}

export type Volume = { apuntes: number; facturas: number; usuarios: number; tamano: string };

/** Volumen aproximado (estadísticas de PostgreSQL, sin recorrer las tablas). */
export async function dataVolume(tenantId: string): Promise<Volume> {
  const [approx, users, size] = await Promise.all([
    query<{ name: string; n: string }>(
      `SELECT relname AS name, greatest(reltuples, 0)::bigint::text AS n FROM pg_class
        WHERE oid IN ('raw.account_move_line'::regclass, 'raw.account_move'::regclass)`,
    ),
    query<{ n: string }>("SELECT count(*)::text AS n FROM users WHERE tenant_id = $1 AND active", [tenantId]),
    query<{ size: string }>("SELECT pg_size_pretty(pg_database_size(current_database())) AS size"),
  ]);
  const of = (name: string) => Number(approx.find((row) => row.name === name)?.n ?? 0);
  return { apuntes: of("account_move_line"), facturas: of("account_move"), usuarios: Number(users[0]?.n ?? 0), tamano: size[0]?.size ?? "—" };
}
