"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { parseFitConfig, type FitConfigInput } from "@/lib/crm-fit-check";
import { query } from "@/lib/db";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type FitResult = { ok: boolean; message: string; errores?: string[] };

/** Guarda qué es una cuenta de encaje alto para este cliente. Solo administración. */
export async function saveFitConfigAction(input: FitConfigInput): Promise<FitResult> {
  const user = await requireRole("cliente_admin");
  const parsed = parseFitConfig({
    sectores: String(input?.sectores ?? "").slice(0, 4000),
    zonas: String(input?.zonas ?? "").slice(0, 4000),
    plantilla_min: String(input?.plantilla_min ?? ""),
    plantilla_max: String(input?.plantilla_max ?? ""),
    interes_dias: String(input?.interes_dias ?? ""),
  });
  if (!parsed.ok) return { ok: false, message: "Revisa los criterios:", errores: parsed.errors };
  const value = parsed.value;
  await query(
    `INSERT INTO crm_fit_config (tenant_id, sectores, zonas, plantilla_min, plantilla_max, interes_dias, updated_by)
     VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6, $7)
     ON CONFLICT (tenant_id)
     DO UPDATE SET sectores = EXCLUDED.sectores, zonas = EXCLUDED.zonas, plantilla_min = EXCLUDED.plantilla_min,
                   plantilla_max = EXCLUDED.plantilla_max, interes_dias = EXCLUDED.interes_dias,
                   updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [user.tenantId, JSON.stringify(value.sectores), JSON.stringify(value.zonas), value.plantilla_min, value.plantilla_max, value.interes_dias, user.id],
  );
  await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.encaje", entity: "crm_fit_config", entityId: "criterios", detail: { sectores: value.sectores.length, zonas: value.zonas.length, plantilla_min: value.plantilla_min, plantilla_max: value.plantilla_max, interes_dias: value.interes_dias }, ip: await clientIp() });
  revalidatePath("/ajustes/encaje");
  return { ok: true, message: "Criterios de encaje guardados." };
}
