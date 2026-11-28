"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { saveSimSettings } from "@/lib/simulador";
import { settingsInput } from "@/lib/simulador-schema";
import { requireRole } from "@/lib/session";

export type SettingsActionState = { ok: boolean; message: string; errores?: Record<string, string> } | null;

/** Guarda los ajustes del simulador del cliente. Solo la administración del cliente. */
export async function saveSimSettingsAction(_: SettingsActionState, form: FormData): Promise<SettingsActionState> {
  const user = await requireRole("cliente_admin");
  const parsed = settingsInput.safeParse({
    horizonte: form.get("horizonte"),
    mes_inicio: form.get("mes_inicio"),
    sector: form.get("sector"),
    compartir_por_defecto: form.get("compartir_por_defecto") === "on",
    ayuda_claude: form.get("ayuda_claude") === "on",
    max_escenarios: form.get("max_escenarios"),
  });
  if (!parsed.success) {
    const errores: Record<string, string> = {};
    for (const issue of parsed.error.issues) errores[String(issue.path[0] ?? "formulario")] ??= issue.message;
    return { ok: false, message: "Revisa los campos marcados.", errores };
  }
  try {
    await saveSimSettings(user.tenantId, user.id, parsed.data);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "simulador.ajustes", entity: "sim_settings", entityId: user.tenantId, detail: { ...parsed.data }, ip: await clientIp() });
  } catch (error) {
    return { ok: false, message: error instanceof EngineError ? error.message : `No se han podido guardar (${failureCause(error)}).` };
  }
  revalidatePath("/ajustes/simulador");
  revalidatePath("/simulador");
  return { ok: true, message: "Ajustes guardados." };
}
