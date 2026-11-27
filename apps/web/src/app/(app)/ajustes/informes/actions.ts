"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { biPlusTemplate, instantiateTemplate } from "@/lib/reports/bi-plus-templates";
import { DEFAULT_SLUGS } from "@/lib/reports/defaults";
import { deleteReport, getVersion, RESERVED_SLUGS, saveReport, validateReport } from "@/lib/reports/store";
import { applyTemplateMetrics, listTemplates } from "@/lib/reports/templates";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type ReportActionState = { ok: boolean; message: string; errores?: string[] } | null;

const MAX_JSON_BYTES = 200_000;

function refresh(slug: string) {
  revalidatePath("/ajustes/informes");
  revalidatePath("/informes");
  revalidatePath(DEFAULT_SLUGS.includes(slug) ? `/${slug}` : `/informes/${slug}`);
}

/** Importa un informe desde su JSON. Si el identificador ya existe, guarda una versión nueva. */
export async function importReport(_previous: ReportActionState, form: FormData): Promise<ReportActionState> {
  const user = await requireRole("cliente_admin");
  const file = form.get("archivo");
  const pasted = String(form.get("json") ?? "").trim();
  const text = file instanceof File && file.size > 0 ? await file.text() : pasted;
  if (!text) return { ok: false, message: "Elige un archivo JSON o pega su contenido." };
  if (text.length > MAX_JSON_BYTES) return { ok: false, message: "El archivo es demasiado grande para ser un informe." };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, message: "El contenido no es un JSON válido." };
  }
  // Un archivo exportado lleva el informe dentro de «informe»; también vale el informe a secas.
  const candidate = data && typeof data === "object" && "informe" in data ? (data as { informe: unknown }).informe : data;
  try {
    const checked = await validateReport(user.tenantId, candidate);
    if (!checked.ok) return { ok: false, message: "El informe no cumple el formato.", errores: checked.errores };
    const slug = checked.config.slug;
    if (RESERVED_SLUGS.has(slug) && !DEFAULT_SLUGS.includes(slug)) {
      return { ok: false, message: `El identificador «${slug}» está reservado. Cámbialo en el JSON e impórtalo de nuevo.` };
    }
    const version = await saveReport(user.tenantId, user.id, checked.config, "Importado desde JSON");
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "informe.importado",
      entity: "report",
      entityId: slug,
      detail: { version, elementos: checked.config.elementos.length },
      ip: await clientIp(),
    });
    refresh(slug);
    return { ok: true, message: `«${checked.config.titulo}» guardado como versión ${version}.` };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}

/** Vuelve a una versión anterior. No borra nada: la restaurada pasa a ser la versión más reciente. */
export async function restoreVersion(_previous: ReportActionState, form: FormData): Promise<ReportActionState> {
  const user = await requireRole("cliente_admin");
  const slug = String(form.get("slug") ?? "");
  const version = Number(form.get("version"));
  if (!/^[a-z0-9-]{1,60}$/.test(slug) || !Number.isInteger(version) || version < 1) {
    return { ok: false, message: "La versión indicada no es válida." };
  }
  const stored = await getVersion(user.tenantId, slug, version);
  if (!stored) return { ok: false, message: "Esa versión ya no existe." };
  try {
    const checked = await validateReport(user.tenantId, stored);
    if (!checked.ok) {
      return { ok: false, message: "Esa versión usa métricas que ya no existen y no se puede restaurar.", errores: checked.errores };
    }
    const saved = await saveReport(user.tenantId, user.id, checked.config, `Restaurada la versión ${version}`);
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "informe.restaurado",
      entity: "report",
      entityId: slug,
      detail: { desde: version, version: saved },
      ip: await clientIp(),
    });
    refresh(slug);
    return { ok: true, message: `Restaurada la versión ${version} como versión ${saved}.` };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}

/** Borra la versión guardada y su historial. Un informe de partida vuelve a su configuración original. */
export async function removeReport(_previous: ReportActionState, form: FormData): Promise<ReportActionState> {
  const user = await requireRole("cliente_admin");
  const slug = String(form.get("slug") ?? "");
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return { ok: false, message: "El informe indicado no es válido." };
  const removed = await deleteReport(user.tenantId, slug);
  if (!removed) return { ok: false, message: "Ese informe no tiene ninguna versión guardada." };
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: DEFAULT_SLUGS.includes(slug) ? "informe.restablecido" : "informe.borrado",
    entity: "report",
    entityId: slug,
    ip: await clientIp(),
  });
  refresh(slug);
  return { ok: true, message: DEFAULT_SLUGS.includes(slug) ? "Informe restablecido a su configuración original." : "Informe borrado." };
}

/**
 * Aplica una plantilla de sector: crea sus métricas y guarda sus informes. Cada informe pasa la
 * misma validación que cualquier otro. Si alguno ya existía, queda como versión nueva.
 */
export async function applyTemplate(_previous: ReportActionState, form: FormData): Promise<ReportActionState> {
  const user = await requireRole("sentidino_admin");
  const id = String(form.get("plantilla") ?? "");
  try {
    const template = (await listTemplates(user.tenantId)).find((item) => item.id === id);
    if (!template) return { ok: false, message: "Esa plantilla no existe." };
    // Primero las métricas: los informes las necesitan para validar.
    await applyTemplateMetrics(user.tenantId, id);
    const checked = await Promise.all(template.informes.map((report) => validateReport(user.tenantId, report)));
    const errores = checked.flatMap((result) => (result.ok ? [] : result.errores));
    if (errores.length) return { ok: false, message: "La plantilla tiene informes que no encajan con el catálogo de este cliente.", errores };
    const saved: string[] = [];
    for (const result of checked) {
      if (!result.ok) continue;
      await saveReport(user.tenantId, user.id, result.config, `Plantilla ${template.nombre}`);
      saved.push(result.config.titulo);
      refresh(result.config.slug);
    }
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "plantilla.aplicada",
      entity: "template",
      entityId: id,
      detail: { informes: saved, metricas: template.metricas.map((metric) => metric.id) },
      ip: await clientIp(),
    });
    revalidatePath("/ajustes/metricas");
    return { ok: true, message: `Plantilla aplicada: ${saved.length} informes (${saved.join(", ")}) y ${template.metricas.length} métricas.` };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}

/**
 * Crea un informe de BI+ desde una plantilla. Solo configuración: no toca datos ni métricas. El
 * permiso se comprueba aquí, en servidor: administrador del cliente con el módulo BI+ contratado.
 * Un identificador de plantilla inexistente se rechaza.
 */
export async function applyBiPlusTemplate(_previous: ReportActionState, form: FormData): Promise<ReportActionState> {
  const user = await requireRole("cliente_admin");
  if (!user.modules.includes("bi_plus")) return { ok: false, message: "Este cliente no tiene contratado Sentidiño BI+." };
  const id = String(form.get("plantilla") ?? "");
  const template = biPlusTemplate(id);
  if (!template) return { ok: false, message: "Esa plantilla no existe." };
  try {
    const checked = await validateReport(user.tenantId, instantiateTemplate(id));
    if (!checked.ok) return { ok: false, message: "La plantilla no encaja con el catálogo de este cliente.", errores: checked.errores };
    const version = await saveReport(user.tenantId, user.id, checked.config, `Plantilla de BI+ ${template.nombre}`);
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "plantilla.bi_plus.aplicada",
      entity: "report",
      entityId: checked.config.slug,
      detail: { plantilla: id, version },
      ip: await clientIp(),
    });
    refresh(checked.config.slug);
    return { ok: true, message: `Informe «${template.nombre}» creado (versión ${version}). Lo encuentras en Informes.` };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}
