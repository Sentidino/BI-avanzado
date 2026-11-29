"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { parseBudget } from "@/lib/project-forms";
import { saveProjectBudget } from "@/lib/projects";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type BudgetState = { ok: boolean; message: string } | null;

/** Solo la administración del cliente guarda presupuestos. Cada guardado es una versión nueva. */
export async function saveBudget(key: string, _previous: BudgetState, form: FormData): Promise<BudgetState> {
  const user = await requireRole("cliente_admin");
  const parsed = parseBudget(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  try {
    await saveProjectBudget(user.tenantId, user.id, key, parsed.value);
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "proyectos.presupuesto", entity: "project_budget", entityId: key, detail: { ...parsed.value }, ip: await clientIp() });
  revalidatePath(`/proyectos/${key}`);
  revalidatePath(`/proyectos/${key}/presupuesto`);
  return { ok: true, message: "Presupuesto guardado como una versión nueva. La ficha ya lo usa." };
}
