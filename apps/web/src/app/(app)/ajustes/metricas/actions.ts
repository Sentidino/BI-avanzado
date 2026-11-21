"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { deleteCustomMetric, saveCustomMetric, type CustomMetricInput } from "@/lib/custom-metrics";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type MetricActionState = { ok: boolean; message: string } | null;

const ids = (values: FormDataEntryValue[]) => values.map(Number).filter((value) => Number.isInteger(value) && value > 0);

/** Crea o cambia una métrica a medida. Solo Sentidiño: una fórmula mal pensada confunde a todo el cliente. */
export async function saveMetric(_previous: MetricActionState, form: FormData): Promise<MetricActionState> {
  const user = await requireRole("sentidino_admin");
  const id = String(form.get("id") ?? "").trim();
  const tipo = form.get("tipo") === "filtrada" ? "filtrada" : "formula";
  if (!/^[a-z][a-z0-9_]{1,59}$/.test(id)) {
    return { ok: false, message: "El identificador admite minúsculas, números y guion bajo, y empieza por letra." };
  }
  const filtros: Record<string, number[]> = {};
  for (const dimension of ["cuenta", "diario"]) {
    const values = ids(form.getAll(dimension));
    if (values.length) filtros[dimension] = values;
  }
  const input: CustomMetricInput = {
    nombre: String(form.get("nombre") ?? "").trim(),
    descripcion: String(form.get("descripcion") ?? "").trim(),
    categoria: String(form.get("categoria") ?? ""),
    unidad: String(form.get("unidad") ?? ""),
    sentido: String(form.get("sentido") ?? ""),
    tipo,
    ...(tipo === "formula" ? { expresion: String(form.get("expresion") ?? "") } : { metrica: String(form.get("metrica") ?? ""), filtros }),
  };
  if (input.nombre.length < 2) return { ok: false, message: "Ponle un nombre a la métrica." };
  try {
    await saveCustomMetric(user.tenantId, id, input);
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "metrica.guardada",
    entity: "metric",
    entityId: id,
    detail: { tipo, definicion: tipo === "formula" ? input.expresion : { metrica: input.metrica, filtros } },
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/metricas");
  return { ok: true, message: `«${input.nombre}» guardada. Ya se puede usar en los informes y en el asistente.` };
}

export async function removeMetric(_previous: MetricActionState, form: FormData): Promise<MetricActionState> {
  const user = await requireRole("sentidino_admin");
  const id = String(form.get("id") ?? "");
  try {
    await deleteCustomMetric(user.tenantId, id);
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "metrica.borrada", entity: "metric", entityId: id, ip: await clientIp() });
  revalidatePath("/ajustes/metricas");
  return { ok: true, message: "Métrica borrada." };
}
