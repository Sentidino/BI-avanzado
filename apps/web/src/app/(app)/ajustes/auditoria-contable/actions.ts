"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { saveAuditSettings } from "@/lib/bi-plus";
import { FRAMEWORKS, type Framework } from "@/lib/bi-plus-labels";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";
import { parseAmount } from "@/lib/targets-format";

export type AuditSettingsState = { ok: boolean; message: string } | null;

export async function saveAuditSettingsAction(_previous: AuditSettingsState, form: FormData): Promise<AuditSettingsState> {
  const user = await requireRole("cliente_admin");
  const marco = String(form.get("marco") ?? "");
  if (!(FRAMEWORKS as readonly string[]).includes(marco)) return { ok: false, message: "El marco contable no es válido." };
  const parsed = parseAmount(String(form.get("materialidad") ?? ""));
  if (!parsed.ok) return { ok: false, message: parsed.error };
  // Vacío = sin materialidad: las reglas solo ignoran diferencias de menos de medio céntimo.
  const materialidad = parsed.value ?? "0.00";
  try {
    await saveAuditSettings(user.tenantId, user.id, { materialidad, marco: marco as Framework });
  } catch (error) {
    return { ok: false, message: error instanceof EngineError ? error.message : `No se han podido guardar los ajustes (${failureCause(error)}).` };
  }
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "bi_plus.ajustes",
    entity: "tenant",
    entityId: user.tenantId,
    detail: { marco, materialidad },
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/auditoria-contable");
  return { ok: true, message: "Ajustes guardados. Se aplican desde la próxima revisión." };
}
