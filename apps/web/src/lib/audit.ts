import "server-only";

import { query } from "@/lib/db";

export type AuditEntry = {
  tenantId: string;
  userId?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  detail?: Record<string, unknown>;
  ip?: string | null;
};

/** Registro de auditoría. Un fallo al escribirlo no debe tumbar la operación principal. */
export async function audit(entry: AuditEntry, run: typeof query = query): Promise<void> {
  try {
    await run(
      `INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, detail, ip)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
      [
        entry.tenantId,
        entry.userId ?? null,
        entry.action,
        entry.entity ?? null,
        entry.entityId ?? null,
        JSON.stringify(entry.detail ?? {}),
        entry.ip ?? null,
      ],
    );
  } catch (error) {
    console.error("No se pudo escribir en audit_log:", error instanceof Error ? error.name : error);
  }
}
