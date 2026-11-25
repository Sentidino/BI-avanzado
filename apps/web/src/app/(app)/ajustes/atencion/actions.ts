"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { parseResponseConfig, type ResponseConfigInput } from "@/lib/crm-fit-check";
import { query } from "@/lib/db";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type ResponseResult = { ok: boolean; message: string; errores?: string[] };

/** Guarda el horario laborable y el objetivo de primera atención. Solo administración. */
export async function saveResponseConfigAction(input: ResponseConfigInput): Promise<ResponseResult> {
  const user = await requireRole("cliente_admin");
  const parsed = parseResponseConfig({
    hora_inicio: String(input?.hora_inicio ?? ""),
    hora_fin: String(input?.hora_fin ?? ""),
    objetivo_min: String(input?.objetivo_min ?? ""),
    objetivos: String(input?.objetivos ?? "").slice(0, 4000),
  });
  if (!parsed.ok) return { ok: false, message: "Revisa la configuración:", errores: parsed.errors };
  const value = parsed.value;
  await query(
    `INSERT INTO crm_response_config (tenant_id, hora_inicio, hora_fin, objetivo_min, objetivos, updated_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     ON CONFLICT (tenant_id)
     DO UPDATE SET hora_inicio = EXCLUDED.hora_inicio, hora_fin = EXCLUDED.hora_fin, objetivo_min = EXCLUDED.objetivo_min,
                   objetivos = EXCLUDED.objetivos, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [user.tenantId, value.hora_inicio, value.hora_fin, value.objetivo_min, JSON.stringify(value.objetivos), user.id],
  );
  await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.atencion", entity: "crm_response_config", entityId: "horario", detail: { hora_inicio: value.hora_inicio, hora_fin: value.hora_fin, objetivo_min: value.objetivo_min, canales: Object.keys(value.objetivos).length }, ip: await clientIp() });
  revalidatePath("/ajustes/atencion");
  return { ok: true, message: "Horario y objetivos guardados." };
}
