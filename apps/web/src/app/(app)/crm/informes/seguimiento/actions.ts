"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { alertAudience } from "@/lib/crm-alerts";
import { getCallContext } from "@/lib/crm-call";
import { query } from "@/lib/db";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { getCurrentUser } from "@/lib/session";

export type PrefResult = { ok: boolean; message: string };
const CHANNELS = ["cualquiera", "correo", "telefono"] as const;

/** Preferencia de contacto de una oportunidad. Se guarda en la app; Odoo no se toca. */
export async function savePrefAction(oportunidad: number, noContactar: boolean, canal: string): Promise<PrefResult> {
  const user = await getCurrentUser();
  if (!Number.isInteger(oportunidad) || oportunidad <= 0) return { ok: false, message: "Elige una oportunidad." };
  if (!(CHANNELS as readonly string[]).includes(canal)) return { ok: false, message: "Canal no válido." };
  try {
    const audience = await alertAudience();
    if (audience.kind === "ninguno") return { ok: false, message: "Las preferencias de contacto son para comerciales con cartera y para la administración." };
    if (!(await getCallContext(user.tenantId, audience, oportunidad))) return { ok: false, message: "La oportunidad no existe, está cerrada o no es de tu cartera." };
    await query(
      `INSERT INTO crm_followup_prefs (tenant_id, oportunidad_id, no_contactar, canal, updated_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, oportunidad_id)
       DO UPDATE SET no_contactar = EXCLUDED.no_contactar, canal = EXCLUDED.canal, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [user.tenantId, oportunidad, noContactar === true, canal, user.id],
    );
    await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.seguimiento.preferencia", entity: "crm.lead", entityId: String(oportunidad), detail: { no_contactar: noContactar === true, canal }, ip: await clientIp() });
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  revalidatePath("/crm/informes/seguimiento");
  return { ok: true, message: noContactar ? "Guardado: no se recordará el seguimiento de esta oportunidad." : "Preferencia guardada." };
}
