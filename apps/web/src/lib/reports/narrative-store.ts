import "server-only";

import { query } from "@/lib/db";

import type { Scope } from "./bi-plus-blocks";
import { storedNarrativeSchema, type StoredNarrative } from "./narrative-check";

/** Narrativas guardadas de los informes de BI+: lo que pasó la verificación y sobre qué datos. */
export type SavedNarrative = { id: string; contenido: StoredNarrative; corte: string | null; huella: string; creado: string; autor: string | null; model: string };

/** El alcance con el que se escribió: otro periodo u otra empresa es otra narrativa. */
export const narrativeScope = (scope: Scope) => ({ periodo: { desde: scope.desde, hasta: scope.hasta }, empresa: scope.company ?? null });

export async function saveNarrative(entry: { tenantId: string; userId: string; slug: string; scope: Scope; corte: string | null; huella: string; model: string; content: StoredNarrative }): Promise<void> {
  await query(
    `INSERT INTO report_narratives (tenant_id, report_slug, user_id, alcance, corte, huella_datos, contenido, model)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7::jsonb, $8)`,
    [entry.tenantId, entry.slug, entry.userId, JSON.stringify(narrativeScope(entry.scope)), entry.corte, entry.huella, JSON.stringify(entry.content), entry.model.slice(0, 100)],
  );
}

/** La última narrativa de ese informe con ese alcance, o null (también si lo guardado ya no valida). */
export async function latestNarrative(tenantId: string, slug: string, scope: Scope): Promise<SavedNarrative | null> {
  const rows = await query<{ id: string; contenido: unknown; corte: string | null; huella_datos: string; created_at: Date; name: string | null; model: string }>(
    `SELECT n.id::text, n.contenido, n.corte, n.huella_datos, n.created_at, u.name, n.model
       FROM report_narratives n LEFT JOIN users u ON u.id = n.user_id
      WHERE n.tenant_id = $1 AND n.report_slug = $2 AND n.alcance = $3::jsonb
      ORDER BY n.id DESC LIMIT 1`,
    [tenantId, slug, JSON.stringify(narrativeScope(scope))],
  );
  const row = rows[0];
  if (!row) return null;
  const parsed = storedNarrativeSchema.safeParse(row.contenido);
  return parsed.success ? { id: row.id, contenido: parsed.data, corte: row.corte, huella: row.huella_datos, creado: row.created_at.toISOString(), autor: row.name, model: row.model } : null;
}
