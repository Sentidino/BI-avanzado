"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { audit } from "@/lib/audit";
import { changeActionState, createAction, updateAction, type ActionInput } from "@/lib/bi-plus";
import { ACTION_STATE_LABELS, ACTION_STATES, EFFORTS, LEVELS, type ActionState } from "@/lib/bi-plus-labels";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";
import { parseAmount } from "@/lib/targets-format";

export type PlanActionState = { ok: boolean; message: string } | null;

const explain = (error: unknown) => (error instanceof EngineError ? error.message : `No se ha podido completar la operación (${failureCause(error)}).`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

/** Del formulario al cuerpo que espera el motor. Los importes se escriben en español y viajan como cadena decimal. */
function readAction(form: FormData): { ok: true; body: ActionInput } | { ok: false; message: string } {
  const money: Record<string, string> = {};
  for (const [key, label] of [
    ["beneficio_bruto_anual", "El beneficio bruto anual"],
    ["coste_inicial", "El coste inicial"],
    ["coste_recurrente_anual", "El coste recurrente anual"],
  ] as const) {
    const parsed = parseAmount(text(form, key));
    if (!parsed.ok) return { ok: false, message: `${label}: ${parsed.error}` };
    money[key] = parsed.value ?? "0.00";
  }
  const owner = text(form, "responsable_id");
  const due = text(form, "vence");
  const finding = text(form, "hallazgo_id");
  const month = Number(text(form, "mes_inicio_efecto") || "1");
  if (owner && !UUID.test(owner)) return { ok: false, message: "El responsable no es válido." };
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { ok: false, message: "La fecha de vencimiento no es válida." };
  if (finding && !/^\d{1,12}$/.test(finding)) return { ok: false, message: "El hallazgo no es válido." };
  if (!Number.isInteger(month) || month < 1 || month > 12) return { ok: false, message: "El mes de inicio del efecto debe ser de 1 a 12." };
  const level = (key: string, allowed: readonly string[], fallback: string) => (allowed.includes(text(form, key)) ? text(form, key) : fallback);
  return {
    ok: true,
    body: {
      titulo: text(form, "titulo"),
      problema: text(form, "problema"),
      acciones: text(form, "acciones"),
      hipotesis_causal: text(form, "hipotesis_causal") || null,
      prioridad: level("prioridad", LEVELS, "media"),
      esfuerzo: level("esfuerzo", EFFORTS, "medio"),
      confianza: level("confianza", LEVELS, "media"),
      ...money,
      mes_inicio_efecto: month,
      grupo_solape: text(form, "grupo_solape") || null,
      metrica_validacion: text(form, "metrica_validacion") || null,
      limitaciones: text(form, "limitaciones") || null,
      vence: due || null,
      responsable_id: owner || null,
      hallazgo_id: finding ? Number(finding) : null,
    },
  };
}

export async function createActionAction(_: PlanActionState, form: FormData): Promise<PlanActionState> {
  const user = await requireRole("cliente_admin");
  const read = readAction(form);
  if (!read.ok) return read;
  let id: number;
  try {
    id = (await createAction(user.tenantId, read.body)).id;
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.plan.crear", entity: "improvement_action", entityId: String(id), ip: await clientIp() });
  revalidatePath("/bi-plus/plan");
  redirect(`/bi-plus/plan/${id}`);
}

export async function updateActionAction(_: PlanActionState, form: FormData): Promise<PlanActionState> {
  const user = await requireRole("cliente_admin");
  const id = Number(form.get("id"));
  const revision = Number(form.get("revision"));
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(revision) || revision < 0) return { ok: false, message: "La petición no es válida." };
  const read = readAction(form);
  if (!read.ok) return read;
  try {
    await updateAction(user.tenantId, id, { ...read.body, revision });
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.plan.editar", entity: "improvement_action", entityId: String(id), ip: await clientIp() });
  revalidatePath(`/bi-plus/plan/${id}`);
  revalidatePath("/bi-plus/plan");
  return { ok: true, message: "Cambios guardados." };
}

export async function changeActionStateAction(_: PlanActionState, form: FormData): Promise<PlanActionState> {
  const user = await requireRole("cliente_admin");
  const id = Number(form.get("id"));
  const revision = Number(form.get("revision"));
  const estado = text(form, "estado");
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(revision) || revision < 0 || !(ACTION_STATES as readonly string[]).includes(estado)) {
    return { ok: false, message: "La petición no es válida." };
  }
  const body: ActionInput = { estado, revision };
  if (estado === "verificada") {
    const parsed = parseAmount(text(form, "resultado_verificado"));
    if (!parsed.ok) return { ok: false, message: parsed.error };
    if (parsed.value === null || !/^\d{4}-\d{2}-\d{2}$/.test(text(form, "fecha_verificacion"))) {
      return { ok: false, message: "Verificar una acción exige el resultado medido y la fecha de verificación." };
    }
    body.resultado_verificado = parsed.value;
    body.fecha_verificacion = text(form, "fecha_verificacion");
  }
  try {
    await changeActionState(user.tenantId, id, body);
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
  await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.plan.estado", entity: "improvement_action", entityId: String(id), detail: { estado }, ip: await clientIp() });
  revalidatePath(`/bi-plus/plan/${id}`);
  revalidatePath("/bi-plus/plan");
  return { ok: true, message: `Acción pasada a «${ACTION_STATE_LABELS[estado as ActionState]}».` };
}
