"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { DISCARD_REASONS, postponeDate } from "@/lib/crm-alert-text";
import { alertAudience, changeCrmAlerts, type AlertChange } from "@/lib/crm-alerts";
import { EngineError } from "@/lib/engine";
import { todayInMadrid } from "@/lib/periods";
import { clientIp } from "@/lib/request";
import { getCurrentUser } from "@/lib/session";

export type AlertActionState = { ok: boolean; message: string } | null;

const DONE: Record<AlertChange["estado"], string> = {
  realizado: "Marcado como hecho.",
  pospuesto: "Pospuesto.",
  descartado: "Descartado.",
};

/** Hecho, posponer o descartar una tarjeta. Solo cambia el estado del aviso en la app: Odoo no se toca. */
export async function changeAlertAction(_previous: AlertActionState, form: FormData): Promise<AlertActionState> {
  const user = await getCurrentUser();
  const ids = String(form.get("ids") ?? "")
    .split(",")
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);
  const estado = form.get("estado");
  if (ids.length === 0 || ids.length > 50) return { ok: false, message: "No se ha indicado qué aviso cambiar." };
  if (estado !== "realizado" && estado !== "pospuesto" && estado !== "descartado") return { ok: false, message: "Acción no válida." };

  const change: AlertChange = { ids, estado };
  if (estado === "pospuesto") {
    const hasta = postponeDate(String(form.get("hasta") ?? ""), todayInMadrid());
    if (!hasta) return { ok: false, message: "Elige hasta cuándo posponerlo." };
    change.hasta = hasta;
  }
  if (estado === "descartado") {
    const motivo = String(form.get("motivo") ?? "");
    if (!(DISCARD_REASONS as readonly string[]).includes(motivo)) return { ok: false, message: "Elige un motivo para descartarlo." };
    change.motivo = motivo;
  }

  try {
    const changed = await changeCrmAlerts(user.tenantId, user.id, await alertAudience(), change);
    if (changed === 0) return { ok: false, message: "Este aviso ya no está abierto o no es tuyo." };
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "crm.aviso",
      entity: "crm_alert",
      entityId: String(ids[0]),
      detail: { estado, senales: ids.length, hasta: change.hasta, motivo: change.motivo },
      ip: await clientIp(),
    });
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  revalidatePath("/crm/hoy");
  return { ok: true, message: DONE[estado] };
}
