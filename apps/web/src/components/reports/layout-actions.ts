"use server";

import { revalidatePath } from "next/cache";

import { sanitizeLayout } from "@/lib/reports/layout";
import { resetLayout, saveLayout } from "@/lib/reports/layout-store";
import { getReport } from "@/lib/reports/store";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

export type LayoutResult = { ok: boolean; message: string };

/** Guarda el orden y los bloques ocultos de un informe para el usuario actual. */
export async function saveLayoutAction(slug: string, path: string, orden: string[], ocultos: string[]): Promise<LayoutResult> {
  const user = await getCurrentUser();
  const report = await getReport(user.tenantId, slug);
  if (!report || !hasRole(user.role, report.acceso)) return { ok: false, message: "Este informe no existe." };
  const layout = sanitizeLayout(report.elementos, orden, ocultos);
  if (!layout) return { ok: false, message: "La disposición no es válida: deja al menos un bloque visible." };
  await saveLayout(user.tenantId, user.id, slug, layout);
  revalidatePath(path);
  return { ok: true, message: "Disposición guardada." };
}

/** Vuelve a la disposición del informe. */
export async function resetLayoutAction(slug: string, path: string): Promise<LayoutResult> {
  const user = await getCurrentUser();
  await resetLayout(user.id, slug);
  revalidatePath(path);
  return { ok: true, message: "Disposición restablecida." };
}
