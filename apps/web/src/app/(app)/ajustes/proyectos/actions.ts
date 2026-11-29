"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { parseThresholds } from "@/lib/project-forms";
import { saveProjectSettings } from "@/lib/projects";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type SettingsState = { ok: boolean; message: string } | null;

/** Solo la administración del cliente fija los umbrales de alerta de los proyectos. */
export async function saveSettings(_previous: SettingsState, form: FormData): Promise<SettingsState> {
  const user = await requireRole("cliente_admin");
  const parsed = parseThresholds(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  try {
    await saveProjectSettings(user.tenantId, user.id, parsed.value);
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "proyectos.umbrales", entity: "project_settings", detail: parsed.value, ip: await clientIp() });
  revalidatePath("/ajustes/proyectos");
  revalidatePath("/proyectos", "layout");
  return { ok: true, message: "Umbrales guardados. Las alertas de los proyectos ya los usan." };
}
