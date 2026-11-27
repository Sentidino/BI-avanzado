import "server-only";

import { query } from "@/lib/db";

import { outputHash, type BlockResult, type RunMeta, type Scope } from "./bi-plus-blocks";
import type { BiPlusElement } from "./schema";

/**
 * Registro de ejecuciones de un informe de BI+: qué plantilla, qué alcance, qué corte, qué
 * versiones de reglas y qué huella tuvo la salida. Solo se añade; la misma salida con el mismo
 * alcance no repite fila. Un fallo al anotarlo no tumba el informe.
 */
export async function recordReportRun(input: {
  tenantId: string;
  userId: string;
  slug: string;
  template: string | null;
  scope: Scope;
  elements: BiPlusElement[];
  blocks: Map<string, BlockResult>;
  meta: RunMeta;
}): Promise<void> {
  // Un informe con bloques que no se han podido cargar no es una salida que merezca registro.
  if ([...input.blocks.values()].some((block) => block.bloque === "error")) return;
  const scope = {
    periodo: { desde: input.scope.desde, hasta: input.scope.hasta },
    empresa: input.scope.company ?? null,
    bloques: input.elements.map((element) => ({ id: element.id, bloque: element.bloque, familias: element.familias, solo_abiertos: element.solo_abiertos, limite: element.limite })),
  };
  try {
    await query(
      `INSERT INTO report_runs (tenant_id, report_slug, plantilla, user_id, alcance, corte, sincronizacion_id, ejecucion_id, version_catalogo, version_reglas, huella)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (tenant_id, report_slug, huella, alcance) DO NOTHING`,
      [
        input.tenantId,
        input.slug,
        input.template,
        input.userId,
        JSON.stringify(scope),
        input.meta.corte,
        input.meta.sincronizacion,
        input.meta.ejecucion,
        input.meta.version_catalogo,
        input.meta.version_reglas,
        outputHash(input.blocks),
      ],
    );
  } catch (error) {
    console.error("No se pudo anotar la ejecución del informe:", error instanceof Error ? error.name : "error");
  }
}

export type ReportRunRow = { id: string; fecha: string; plantilla: string | null; corte: string | null; version_reglas: string | null; huella: string };

/** Últimas ejecuciones de un informe, para mostrar su trazabilidad. */
export async function listReportRuns(tenantId: string, slug: string, limit = 10): Promise<ReportRunRow[]> {
  const rows = await query<{ id: string; created_at: Date; plantilla: string | null; corte: string | null; version_reglas: string | null; huella: string }>(
    `SELECT id::text, created_at, plantilla, corte, version_reglas, huella FROM report_runs
      WHERE tenant_id = $1 AND report_slug = $2 ORDER BY id DESC LIMIT $3`,
    [tenantId, slug, limit],
  );
  return rows.map((row) => ({ id: row.id, fecha: row.created_at.toISOString(), plantilla: row.plantilla, corte: row.corte, version_reglas: row.version_reglas, huella: row.huella }));
}
