"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { saveTaxSettings } from "@/lib/bi-plus";
import { TERRITORIES } from "@/lib/bi-plus-labels";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireCapability } from "@/lib/session";

export type TaxSettingsState = { ok: boolean; message: string } | null;

/** «Sin indicar» es null: no se supone criterio de caja, SII ni prorrata. */
const triState = (value: FormDataEntryValue | null): boolean | null => (value === "si" ? true : value === "no" ? false : null);

export async function saveTaxSettingsAction(_previous: TaxSettingsState, form: FormData): Promise<TaxSettingsState> {
  const user = await requireCapability("fiscal.configurar");
  const territory = String(form.get("territorio") ?? "");
  if (territory && !(TERRITORIES as readonly string[]).includes(territory)) return { ok: false, message: "El territorio fiscal no es válido." };
  const settings = { territorio: territory || null, criterio_caja: triState(form.get("criterio_caja")), sii: triState(form.get("sii")), prorrata: triState(form.get("prorrata")) };
  try {
    await saveTaxSettings(user.tenantId, user.id, settings);
  } catch (error) {
    return { ok: false, message: error instanceof EngineError ? error.message : `No se han podido guardar los ajustes (${failureCause(error)}).` };
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.ajustes", entity: "tenant", entityId: user.tenantId, detail: settings, ip: await clientIp() });
  revalidatePath("/ajustes/fiscalidad");
  revalidatePath("/bi-plus/fiscalidad");
  return { ok: true, message: "Ajustes fiscales guardados. Se aplican desde la próxima revisión." };
}
