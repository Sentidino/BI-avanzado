import "server-only";

import { after } from "next/server";

import { viewFilters } from "@/lib/audit-labels";
import { query } from "@/lib/db";
import { clientIp } from "@/lib/request";

/** Para el registro: el tipo de error y su código de PostgreSQL, nunca el mensaje con datos. */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return `${error instanceof Error ? error.name : "error"}${typeof code === "string" ? ` ${code}` : ""}`;
}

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
    console.error("No se pudo escribir en audit_log:", errorCode(error));
  }
}

/** Lo que un usuario ha consultado: informe, tabla de detalle, exportación o pregunta. */
export type ViewEntry = {
  tenantId: string;
  userId: string;
  action: "informe.consultado" | "detalle.consultado" | "detalle.exportado" | "informe.exportado" | "asistente.pregunta";
  entity: string;
  entityId: string;
  detail?: Record<string, unknown>;
  ip?: string | null;
};

/** Minutos durante los que la misma consulta repetida no vuelve a anotarse. */
const VIEW_DEDUPE_MINUTES = 10;

/**
 * Anota una consulta. Abrir el mismo informe con los mismos filtros varias veces seguidas deja
 * una sola línea: el registro dice quién vio qué, no cuántas veces recargó la página.
 */
export async function auditView(entry: ViewEntry, run: typeof query = query): Promise<void> {
  try {
    await run(
      `INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, detail, ip)
       SELECT $1::uuid, $2::uuid, $3::text, $4::text, $5::text, $6::jsonb, $7::text
        WHERE NOT EXISTS (
          SELECT 1 FROM audit_log
           WHERE tenant_id = $1::uuid AND user_id = $2::uuid AND action = $3::text AND entity_id = $5::text
             AND detail = $6::jsonb AND created_at > now() - make_interval(mins => $8::int))`,
      [
        entry.tenantId,
        entry.userId,
        entry.action,
        entry.entity,
        entry.entityId.slice(0, 100),
        JSON.stringify(entry.detail ?? {}),
        entry.ip ?? null,
        VIEW_DEDUPE_MINUTES,
      ],
    );
  } catch (error) {
    console.error("No se pudo escribir en audit_log:", errorCode(error));
  }
}

/** Anota que un usuario ha abierto un informe, después de responder para no retrasar la página. */
export async function noteReportView(
  user: { id: string; tenantId: string },
  slug: string,
  params: Record<string, string | string[] | undefined>,
): Promise<void> {
  const ip = await clientIp();
  after(() =>
    auditView({ tenantId: user.tenantId, userId: user.id, action: "informe.consultado", entity: "report", entityId: slug, detail: viewFilters(params), ip }),
  );
}
