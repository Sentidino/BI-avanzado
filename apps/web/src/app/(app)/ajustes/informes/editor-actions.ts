"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { DEFAULT_SLUGS } from "@/lib/reports/defaults";
import { getReport, RESERVED_SLUGS, saveDraftConfig, saveReport, validateReport } from "@/lib/reports/store";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type SaveResult = { ok: true; version: number; slug: string } | { ok: false; message: string; errores?: string[] };

const pathOf = (slug: string) => (DEFAULT_SLUGS.includes(slug) ? `/${slug}` : `/informes/${slug}`);

/** Guarda el borrador del editor como versión nueva, después de validarlo. */
export async function saveDraft(draft: unknown, note: string, isNew: boolean): Promise<SaveResult> {
  const user = await requireRole("cliente_admin");
  try {
    const checked = await validateReport(user.tenantId, draft);
    if (!checked.ok) return { ok: false, message: "Hay cosas que corregir antes de guardar.", errores: checked.errores };
    const slug = checked.config.slug;
    if (isNew) {
      if (RESERVED_SLUGS.has(slug)) return { ok: false, message: `El identificador «${slug}» ya lo usa una página de la aplicación.` };
      if (await getReport(user.tenantId, slug)) return { ok: false, message: `Ya existe un informe con el identificador «${slug}».` };
    }
    const version = await saveReport(user.tenantId, user.id, checked.config, note.trim() || (isNew ? "Creado en el editor" : "Editado"));
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: isNew ? "informe.creado" : "informe.editado",
      entity: "report",
      entityId: slug,
      detail: { version, elementos: checked.config.elementos.length },
      ip: await clientIp(),
    });
    revalidatePath("/ajustes/informes");
    revalidatePath("/informes");
    revalidatePath(pathOf(slug));
    return { ok: true, version, slug };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}

export type PreviewResult = { ok: true; clave: number } | { ok: false; message: string; errores?: string[] };

/**
 * Deja el borrador listo para la vista previa, sin guardarlo como versión. La vista previa es
 * una página aparte (`/vista-previa-informe`) que lo pinta con datos reales.
 */
export async function previewDraft(draft: unknown): Promise<PreviewResult> {
  const user = await requireRole("cliente_admin");
  try {
    const checked = await validateReport(user.tenantId, draft);
    if (!checked.ok) return { ok: false, message: "El borrador todavía no se puede pintar.", errores: checked.errores };
    await saveDraftConfig(user.tenantId, user.id, checked.config);
    return { ok: true, clave: Date.now() };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}

/** Copia un informe con otro identificador, para partir de él. */
export async function duplicateReport(_previous: SaveResult | null, form: FormData): Promise<SaveResult> {
  const user = await requireRole("cliente_admin");
  const from = String(form.get("slug") ?? "");
  const source = /^[a-z0-9-]{1,60}$/.test(from) ? await getReport(user.tenantId, from) : null;
  if (!source) return { ok: false, message: "Ese informe no existe." };
  let slug = `${from}-copia`.slice(0, 60);
  for (let n = 2; RESERVED_SLUGS.has(slug) || (await getReport(user.tenantId, slug)); n++) slug = `${from}-copia-${n}`.slice(0, 60);
  const result = await saveDraft({ ...source, slug, titulo: `${source.titulo} (copia)`.slice(0, 120) }, `Copia de «${source.titulo}»`, true);
  if (result.ok) redirect(`/ajustes/informes/${result.slug}`);
  return result;
}
