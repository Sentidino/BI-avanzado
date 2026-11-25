import "server-only";

import { query } from "@/lib/db";
import type { Layout } from "@/lib/reports/layout";

/** Disposición guardada por un usuario para un informe, o null si usa la de por defecto. */
export async function getLayout(userId: string, slug: string): Promise<Layout | null> {
  const [row] = await query<{ version: number; orden: string[]; ocultos: string[] }>(
    "SELECT version, orden, ocultos FROM report_layouts WHERE user_id = $1 AND report_slug = $2",
    [userId, slug],
  );
  return row ? { version: row.version, orden: row.orden, ocultos: row.ocultos } : null;
}

export async function saveLayout(tenantId: string, userId: string, slug: string, layout: Layout): Promise<void> {
  await query(
    `INSERT INTO report_layouts (user_id, report_slug, tenant_id, version, orden, ocultos, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, now())
     ON CONFLICT (user_id, report_slug)
     DO UPDATE SET version = EXCLUDED.version, orden = EXCLUDED.orden, ocultos = EXCLUDED.ocultos, updated_at = now()`,
    [userId, slug, tenantId, layout.version, JSON.stringify(layout.orden), JSON.stringify(layout.ocultos)],
  );
}

export async function resetLayout(userId: string, slug: string): Promise<void> {
  await query("DELETE FROM report_layouts WHERE user_id = $1 AND report_slug = $2", [userId, slug]);
}
