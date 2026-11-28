"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { audit } from "@/lib/audit";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { approveSimPlan, createSimPlan, deleteSimPlan, getSimPlan, updateSimPlan } from "@/lib/simulador";
import { newPlanInput } from "@/lib/simulador-schema";
import { requireCapability } from "@/lib/session";

export type PlanActionState = { ok: boolean; message: string; errores?: Record<string, string> } | null;

const explain = (error: unknown) => (error instanceof EngineError ? error.message : `No se ha podido completar la operación (${failureCause(error)}).`);

/** Errores por campo, para enseñarlos junto a cada campo y no en un aviso genérico. */
function fieldErrors(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    const key = String(issue.path[0] ?? "formulario");
    errors[key] ??= issue.message;
  }
  return errors;
}

/** Crea un plan y lleva a él. El plan es del usuario que lo crea; nunca escribe en Odoo. */
export async function createPlanAction(_: PlanActionState, form: FormData): Promise<PlanActionState> {
  const user = await requireCapability("simulador.editar");
  const parsed = newPlanInput.safeParse({
    nombre: form.get("nombre"),
    origen: form.get("origen"),
    empresa: form.get("empresa"),
    anio: form.get("anio"),
    mes_inicio: form.get("mes_inicio"),
    horizonte: form.get("horizonte"),
    compartido: form.get("compartido") === "on",
  });
  if (!parsed.success) return { ok: false, message: "Revisa los campos marcados.", errores: fieldErrors(parsed.error.issues) };
  let id: number;
  try {
    const plan = await createSimPlan(user.tenantId, user.id, parsed.data);
    id = plan.id;
    await audit({ tenantId: user.tenantId, userId: user.id, action: "simulador.plan.creado", entity: "sim_plan", entityId: String(id), detail: { origen: plan.origen, horizonte: plan.horizonte }, ip: await clientIp() });
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
  revalidatePath("/simulador");
  redirect(`/simulador/${id}`);
}

const PLAN_ID = /^\d{1,12}$/;

/** Cambia nombre, periodo o si se comparte. Solo el dueño; con la revisión que vio, para no pisar a nadie. */
export async function updatePlanAction(_: PlanActionState, form: FormData): Promise<PlanActionState> {
  const user = await requireCapability("simulador.editar");
  const rawId = String(form.get("id") ?? "");
  const revision = Number(form.get("revision"));
  if (!PLAN_ID.test(rawId) || !Number.isInteger(revision) || revision < 0) return { ok: false, message: "Ese plan no existe." };
  const parsed = newPlanInput.safeParse({
    nombre: form.get("nombre"),
    origen: "cero",
    empresa: null,
    anio: form.get("anio"),
    mes_inicio: form.get("mes_inicio"),
    horizonte: form.get("horizonte"),
    compartido: form.get("compartido") === "on",
  });
  if (!parsed.success) return { ok: false, message: "Revisa los campos marcados.", errores: fieldErrors(parsed.error.issues) };
  const { nombre, anio, mes_inicio, horizonte, compartido } = parsed.data;
  try {
    await updateSimPlan(user.tenantId, user.id, Number(rawId), { nombre, anio, mes_inicio, horizonte, compartido, revision });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "simulador.plan.editado", entity: "sim_plan", entityId: rawId, detail: { horizonte, compartido }, ip: await clientIp() });
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
  revalidatePath("/simulador");
  revalidatePath(`/simulador/${rawId}`);
  return { ok: true, message: "Guardado." };
}

/** Borra un plan propio, con su historial. No toca ningún dato real. */
export async function deletePlanAction(_: PlanActionState, form: FormData): Promise<PlanActionState> {
  const user = await requireCapability("simulador.editar");
  const rawId = String(form.get("id") ?? "");
  if (!PLAN_ID.test(rawId)) return { ok: false, message: "Ese plan no existe." };
  if (form.get("confirmar") !== "on") return { ok: false, message: "Marca la casilla para confirmar que quieres borrarlo." };
  try {
    const plan = await getSimPlan(user.tenantId, user.id, Number(rawId));
    await deleteSimPlan(user.tenantId, user.id, plan.id);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "simulador.plan.borrado", entity: "sim_plan", entityId: rawId, detail: {}, ip: await clientIp() });
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
  revalidatePath("/simulador");
  redirect("/simulador");
}

/**
 * Aprueba un plan propio como presupuesto: el motor congela una copia y el plan deja de poder
 * editarse. Pide confirmación porque no se deshace. Solo el dueño; el motor lo vuelve a exigir.
 */
export async function approvePlanAction(_: PlanActionState, form: FormData): Promise<PlanActionState> {
  const user = await requireCapability("simulador.editar");
  const rawId = String(form.get("id") ?? "");
  if (!PLAN_ID.test(rawId)) return { ok: false, message: "Ese plan no existe." };
  if (form.get("confirmar") !== "on") return { ok: false, message: "Marca la casilla para confirmar que quieres aprobarlo y congelarlo." };
  try {
    const budget = await approveSimPlan(user.tenantId, user.id, Number(rawId));
    await audit({ tenantId: user.tenantId, userId: user.id, action: "simulador.plan.aprobado", entity: "sim_plan", entityId: rawId, detail: { empresa: budget.aprobado ? budget.empresa.id : null }, ip: await clientIp() });
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
  revalidatePath("/simulador");
  revalidatePath(`/simulador/${rawId}`);
  redirect(`/simulador/${rawId}/presupuesto`);
}
