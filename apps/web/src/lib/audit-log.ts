import "server-only";

import { ACTION_GROUPS, type ActionGroup } from "@/lib/audit-labels";
import { query } from "@/lib/db";

export type AuditFilter = { group?: ActionGroup; userId?: string; from?: string; to?: string; page: number };
export type AuditRow = {
  id: string;
  fecha: string;
  usuario: string | null;
  accion: string;
  entidad: string | null;
  detalle: Record<string, unknown>;
  ip: string | null;
};

export const AUDIT_PAGE_SIZE = 50;

/** Registro de auditoría de un cliente, del más reciente al más antiguo. */
export async function listAudit(tenantId: string, filter: AuditFilter): Promise<{ filas: AuditRow[]; total: number }> {
  // Las condiciones son texto fijo; los valores viajan siempre como parámetros.
  const where = ["a.tenant_id = $1"];
  const params: unknown[] = [tenantId];
  const add = (clause: string, value: unknown) => {
    params.push(value);
    where.push(clause.replace("?", `$${params.length}`));
  };
  if (filter.group) add("a.action LIKE ANY(?::text[])", [...ACTION_GROUPS[filter.group].patterns]);
  if (filter.userId) add("a.user_id = ?::uuid", filter.userId);
  if (filter.from) add("a.created_at >= (?::date AT TIME ZONE 'Europe/Madrid')", filter.from);
  if (filter.to) add("a.created_at < ((?::date + 1) AT TIME ZONE 'Europe/Madrid')", filter.to);
  const condition = where.join(" AND ");
  type Row = {
    id: string;
    created_at: Date;
    name: string | null;
    action: string;
    entity_id: string | null;
    detail: Record<string, unknown> | null;
    ip: string | null;
  };
  const [rows, count] = await Promise.all([
    query<Row>(
      `SELECT a.id::text, a.created_at, u.name, a.action, a.entity_id, a.detail, a.ip
         FROM audit_log a LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
        WHERE ${condition}
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT ${AUDIT_PAGE_SIZE} OFFSET $${params.length + 1}`,
      [...params, Math.max(0, filter.page - 1) * AUDIT_PAGE_SIZE],
    ),
    query<{ total: string }>(`SELECT count(*) AS total FROM audit_log a WHERE ${condition}`, params),
  ]);
  return {
    filas: rows.map((row) => ({
      id: row.id,
      fecha: row.created_at.toISOString(),
      usuario: row.name,
      accion: row.action,
      entidad: row.entity_id,
      detalle: row.detail ?? {},
      ip: row.ip,
    })),
    total: Number(count[0]?.total ?? 0),
  };
}
