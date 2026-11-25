"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { alertAudience } from "@/lib/crm-alerts";
import { getCallContext } from "@/lib/crm-call";
import { saveDealMap } from "@/lib/crm-decision";
import { checkDealMap, dealMapSchema } from "@/lib/crm-decision-check";
import { EngineError } from "@/lib/engine";
import { todayInMadrid } from "@/lib/periods";
import { clientIp } from "@/lib/request";
import { getCurrentUser } from "@/lib/session";

export type SaveResult = { ok: boolean; message: string; errores?: string[] };

/** Guarda el mapa de decisión de una oportunidad. Solo en la app: Odoo no se toca. */
export async function saveDealMapAction(oportunidad: number, raw: unknown): Promise<SaveResult> {
  const user = await getCurrentUser();
  if (!Number.isInteger(oportunidad) || oportunidad <= 0) return { ok: false, message: "Elige una oportunidad." };
  const parsed = dealMapSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Revisa el formulario: hay algún dato demasiado largo o una fecha no válida." };
  const errors = checkDealMap(parsed.data, todayInMadrid());
  if (errors.length) return { ok: false, message: "Antes de guardar, corrige esto:", errores: errors };
  try {
    // Mismo control que al leer: la oportunidad tiene que ser visible para quien guarda.
    const audience = await alertAudience();
    if (audience.kind === "ninguno") return { ok: false, message: "El mapa de decisión es para comerciales con cartera y para la administración." };
    if (!(await getCallContext(user.tenantId, audience, oportunidad))) return { ok: false, message: "La oportunidad no existe, está cerrada o no es de tu cartera." };
    await saveDealMap(user.tenantId, user.id, oportunidad, parsed.data);
    const confirmed = Object.values(parsed.data.papeles).filter((role) => role.estado === "confirmado").length;
    // En la auditoría, qué se cambió y cuánto, sin nombres de personas.
    await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.decision", entity: "crm.lead", entityId: String(oportunidad), detail: { papeles_confirmados: confirmed }, ip: await clientIp() });
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  revalidatePath("/crm/informes/decision");
  return { ok: true, message: "Mapa de decisión guardado." };
}
