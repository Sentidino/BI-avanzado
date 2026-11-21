import "server-only";

import { cache } from "react";

import { query, transaction } from "@/lib/db";
import type { Role } from "@/lib/roles";

import { getCatalog } from "./catalog";
import { DEFAULT_REPORTS, DEFAULT_SLUGS, defaultReport } from "./defaults";
import { referencedMetrics, reportIssues, reportSchema, type ReportConfig } from "./schema";

/**
 * Informes guardados. Los seis de partida viven en el código como configuración; en cuanto uno
 * se edita, su versión de la base de datos manda. Cada guardado deja una versión en el historial.
 */
export type ReportSummary = {
  slug: string;
  titulo: string;
  descripcion: string;
  /** De partida: viene con el producto. Se puede editar y restablecer, pero no borrar. */
  dePartida: boolean;
  /** Tiene una versión propia guardada. */
  personalizado: boolean;
  version: number;
  actualizado: string | null;
  elementos: number;
  /** Rol mínimo que puede verlo. */
  acceso: Role;
};

/** Rutas que no puede usar un informe a medida: ya son páginas de la aplicación. */
export const RESERVED_SLUGS = new Set([...DEFAULT_SLUGS, "flujo-de-caja-libre", "facturas-pendientes", "nuevo", "nuevo-informe", "vista-previa"]);

type Row = { slug: string; config: unknown; version: number; updated_at: Date };

function parseStored(row: Row): ReportConfig | null {
  const parsed = reportSchema.safeParse(row.config);
  // Una configuración que ya no cumple el esquema no rompe la app: se ignora y manda la de partida.
  return parsed.success ? parsed.data : null;
}

/** Configuración vigente de un informe, o null si no existe. */
export const getReport = cache(async (tenantId: string, slug: string): Promise<ReportConfig | null> => {
  const rows = await query<Row>(
    "SELECT slug, config, version, updated_at FROM reports WHERE tenant_id = $1 AND slug = $2",
    [tenantId, slug],
  );
  const stored = rows[0] ? parseStored(rows[0]) : null;
  return stored ?? defaultReport(slug);
});

export async function listReports(tenantId: string): Promise<ReportSummary[]> {
  const rows = await query<Row>(
    "SELECT slug, config, version, updated_at FROM reports WHERE tenant_id = $1 ORDER BY slug",
    [tenantId],
  );
  const stored = new Map(rows.map((row) => [row.slug, row]));
  const summary = (config: ReportConfig, row: Row | undefined, dePartida: boolean): ReportSummary => ({
    slug: config.slug,
    titulo: config.titulo,
    descripcion: config.descripcion,
    dePartida,
    personalizado: Boolean(row),
    version: row?.version ?? 0,
    actualizado: row?.updated_at.toISOString() ?? null,
    elementos: config.elementos.length,
    acceso: config.acceso,
  });
  const defaults = DEFAULT_REPORTS.map((base) => {
    const row = stored.get(base.slug);
    return summary((row && parseStored(row)) || base, row, true);
  });
  const custom = rows
    .filter((row) => !DEFAULT_SLUGS.includes(row.slug))
    .flatMap((row) => {
      const config = parseStored(row);
      return config ? [summary(config, row, false)] : [];
    });
  return [...defaults, ...custom];
}

/** Valida una configuración: forma, y que sus métricas, dimensiones y filtros existan en el catálogo. */
export async function validateReport(
  tenantId: string,
  input: unknown,
): Promise<{ ok: true; config: ReportConfig } | { ok: false; errores: string[] }> {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errores: reportIssues(parsed.error) };
  const catalog = await getCatalog(tenantId);
  const metrics = new Map(catalog.metricas.map((metric) => [metric.id, metric]));
  const errores: string[] = [];
  for (const use of referencedMetrics(parsed.data)) {
    const metric = metrics.get(use.metric);
    if (!metric) {
      errores.push(`${use.element}: la métrica «${use.metric}» no existe en el catálogo.`);
      continue;
    }
    if (use.dimension && !metric.dimensiones.includes(use.dimension)) {
      errores.push(`${use.element}: «${metric.nombre}» no se puede desglosar por «${use.dimension}».`);
    }
    for (const filter of use.applies) {
      if (!metric.filtros.includes(filter)) {
        errores.push(`${use.element}: «${metric.nombre}» no se puede filtrar por «${filter}».`);
      }
    }
  }
  return errores.length ? { ok: false, errores: [...new Set(errores)] } : { ok: true, config: parsed.data };
}

/** Guarda una configuración ya validada como versión nueva. */
export async function saveReport(
  tenantId: string,
  userId: string,
  config: ReportConfig,
  note: string,
): Promise<number> {
  return transaction(async (run) => {
    const rows = await run<{ id: string; version: number }>(
      `INSERT INTO reports (tenant_id, slug, title, config, version, updated_by)
       VALUES ($1, $2, $3, $4::jsonb, 1, $5)
       ON CONFLICT (tenant_id, slug) DO UPDATE
         SET title = EXCLUDED.title, config = EXCLUDED.config, version = reports.version + 1,
             updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING id, version`,
      [tenantId, config.slug, config.titulo, JSON.stringify(config), userId],
    );
    const saved = rows[0];
    if (!saved) throw new Error("No se ha podido guardar el informe.");
    await run(
      `INSERT INTO report_versions (report_id, version, tenant_id, config, note, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      [saved.id, saved.version, tenantId, JSON.stringify(config), note.slice(0, 200), userId],
    );
    return saved.version;
  });
}

export type ReportVersion = { version: number; nota: string; fecha: string; autor: string | null; elementos: number };

export async function listVersions(tenantId: string, slug: string): Promise<ReportVersion[]> {
  const rows = await query<{ version: number; note: string; created_at: Date; name: string | null; config: unknown }>(
    `SELECT v.version, v.note, v.created_at, u.name, v.config
       FROM report_versions v
       JOIN reports r ON r.id = v.report_id
       LEFT JOIN users u ON u.id = v.created_by
      WHERE r.tenant_id = $1 AND v.tenant_id = $1 AND r.slug = $2
      ORDER BY v.version DESC LIMIT 50`,
    [tenantId, slug],
  );
  return rows.map((row) => ({
    version: row.version,
    nota: row.note,
    fecha: row.created_at.toISOString(),
    autor: row.name,
    elementos: Array.isArray((row.config as { elementos?: unknown[] }).elementos)
      ? (row.config as { elementos: unknown[] }).elementos.length
      : 0,
  }));
}

/** Configuración de una versión anterior, sin validar: quien la restaure la pasa por validateReport. */
export async function getVersion(tenantId: string, slug: string, version: number): Promise<unknown | null> {
  const rows = await query<{ config: unknown }>(
    `SELECT v.config FROM report_versions v JOIN reports r ON r.id = v.report_id
      WHERE r.tenant_id = $1 AND v.tenant_id = $1 AND r.slug = $2 AND v.version = $3`,
    [tenantId, slug, version],
  );
  return rows[0]?.config ?? null;
}

/** Borra la versión guardada. Un informe de partida vuelve a su configuración original. */
export async function deleteReport(tenantId: string, slug: string): Promise<boolean> {
  const rows = await query<{ id: string }>("DELETE FROM reports WHERE tenant_id = $1 AND slug = $2 RETURNING id", [
    tenantId,
    slug,
  ]);
  return rows.length > 0;
}

/** Guarda el borrador que el usuario quiere ver en la vista previa. Se sobrescribe cada vez. */
export async function saveDraftConfig(tenantId: string, userId: string, config: ReportConfig): Promise<void> {
  await query(
    `INSERT INTO report_drafts (tenant_id, user_id, config) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (tenant_id, user_id) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`,
    [tenantId, userId, JSON.stringify(config)],
  );
}

export async function getDraftConfig(tenantId: string, userId: string): Promise<ReportConfig | null> {
  const rows = await query<{ config: unknown }>("SELECT config FROM report_drafts WHERE tenant_id = $1 AND user_id = $2", [
    tenantId,
    userId,
  ]);
  const parsed = rows[0] ? reportSchema.safeParse(rows[0].config) : null;
  return parsed?.success ? parsed.data : null;
}
