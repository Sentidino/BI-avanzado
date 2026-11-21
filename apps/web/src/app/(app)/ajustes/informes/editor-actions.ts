"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { catalogText } from "@/lib/assistant/tools";
import { dailyLimit, logQuestion, questionsToday } from "@/lib/assistant/usage";
import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { DEFAULT_SLUGS } from "@/lib/reports/defaults";
import { proposeCall, proposeReport } from "@/lib/reports/propose";
import type { ReportConfig } from "@/lib/reports/schema";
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

export type AiResult = { ok: true; config: ReportConfig; explicacion: string } | { ok: false; message: string; errores?: string[] };

/**
 * Pide a Claude un informe a partir de una descripción. Devuelve una configuración ya validada
 * para cargarla en el editor: no se guarda hasta que el usuario la revisa y pulsa Guardar.
 */
export async function proposeWithAi(description: string): Promise<AiResult> {
  const user = await requireRole("cliente_admin");
  const text = description.trim();
  if (text.length < 10) return { ok: false, message: "Describe con algo más de detalle qué quieres ver." };
  if (text.length > 1000) return { ok: false, message: "La descripción es demasiado larga: resume lo que quieres ver." };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.CLAUDE_MODEL?.trim()) {
    return { ok: false, message: "El asistente no está configurado: faltan ANTHROPIC_API_KEY o CLAUDE_MODEL." };
  }
  // Cuenta contra el mismo límite diario que las preguntas al asistente.
  const limit = dailyLimit();
  if ((await questionsToday(user.tenantId, user.id)) >= limit) {
    return { ok: false, message: `Has llegado al límite de ${limit} peticiones al asistente por día.` };
  }
  const started = Date.now();
  try {
    const { call, model } = proposeCall(await catalogText(user.tenantId));
    const result = await proposeReport({ description: text, model, call, validate: (input) => validateReport(user.tenantId, input) });
    await logQuestion({
      tenantId: user.tenantId,
      userId: user.id,
      question: `[informe] ${text}`,
      model,
      usage: result.usage,
      costUsd: result.costUsd,
      toolCalls: result.intentos,
      outcome: result.ok ? "ok" : "rechazada",
      durationMs: Date.now() - started,
    });
    if (!result.ok) return { ok: false, message: result.message, errores: result.errores };
    // El identificador no puede pisar una página ni otro informe.
    let slug = result.config.slug;
    for (let n = 2; RESERVED_SLUGS.has(slug) || (await getReport(user.tenantId, slug)); n++) slug = `${result.config.slug}-${n}`.slice(0, 60);
    return { ok: true, config: { ...result.config, slug }, explicacion: result.explicacion };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    console.error("Fallo al proponer un informe:", error instanceof Error ? error.name : error);
    return { ok: false, message: "No se ha podido contactar con el asistente. Inténtalo de nuevo en un momento." };
  }
}
