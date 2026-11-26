"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { saveTaxProfile } from "@/lib/bi-plus";
import { TERRITORIES } from "@/lib/bi-plus-labels";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireCapability } from "@/lib/session";

export type TaxSettingsState = { ok: boolean; message: string } | null;

/** «Sin indicar» es null: no se supone criterio de caja, SII ni prorrata. */
const triState = (value: FormDataEntryValue | null): boolean | null => (value === "si" ? true : value === "no" ? false : null);

export async function saveTaxProfileAction(_previous: TaxSettingsState, form: FormData): Promise<TaxSettingsState> {
  const user = await requireCapability("fiscal.configurar");
  const empresa = Number.parseInt(String(form.get("empresa") ?? ""), 10);
  if (!Number.isInteger(empresa) || empresa < 0) return { ok: false, message: "Empresa no válida." };
  const since = String(form.get("vigente_desde") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(Date.parse(since))) return { ok: false, message: "Indica desde qué fecha se aplica este perfil." };
  const territory = String(form.get("territorio") ?? "");
  if (territory && !(TERRITORIES as readonly string[]).includes(territory)) return { ok: false, message: "El territorio fiscal no es válido." };
  const profile = { empresa, vigente_desde: since, territorio: territory || null, criterio_caja: triState(form.get("criterio_caja")), sii: triState(form.get("sii")), prorrata: triState(form.get("prorrata")) };
  try {
    await saveTaxProfile(user.tenantId, user.id, profile);
  } catch (error) {
    return { ok: false, message: error instanceof EngineError ? error.message : `No se ha podido guardar el perfil (${failureCause(error)}).` };
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.perfil", entity: "empresa", entityId: String(empresa), detail: profile, ip: await clientIp() });
  revalidatePath("/ajustes/fiscalidad");
  revalidatePath("/bi-plus", "layout");
  return { ok: true, message: "Perfil fiscal guardado. Se aplica desde la próxima revisión." };
}
