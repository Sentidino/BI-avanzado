import "server-only";

import { engineFetch, EngineError } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";
import { requireRole } from "@/lib/session";
import { labSchema, type Lab } from "@/lib/simulador-lab";
import {
  planDetailSchema,
  planListSchema,
  settingsSchema,
  type NewPlanInput,
  type SettingsInput,
  type SimPlan,
  type SimPlanDetail,
  type SimSettings,
} from "@/lib/simulador-schema";

/**
 * Simulador de gestión: llamadas al motor. Cada una exige el módulo (activado solo por usuario y
 * nunca con ámbito de cartera comercial). El usuario que se manda es el de la sesión.
 */
function parse<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: unknown, what: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", `El motor ha devuelto ${what} con formato inesperado.`);
  return parsed.data;
}

export async function getSimSettings(tenantId: string): Promise<SimSettings> {
  await requireModuleData("simulador");
  return parse(settingsSchema, await engineFetch("/simulador/ajustes", { tenantId }), "los ajustes del simulador");
}

/**
 * Ajustes vistos desde Ajustes → Simulador: es configuración, no datos de la empresa, así que basta
 * con ser administrador del cliente aunque no se tenga el simulador activado para uno mismo.
 */
export async function getSimSettingsForAdmin(tenantId: string): Promise<SimSettings> {
  await requireRole("cliente_admin");
  return parse(settingsSchema, await engineFetch("/simulador/ajustes", { tenantId }), "los ajustes del simulador");
}

export async function saveSimSettings(tenantId: string, userId: string, values: SettingsInput): Promise<SimSettings> {
  await requireRole("cliente_admin");
  return parse(settingsSchema, await engineFetch("/simulador/ajustes", { tenantId, method: "PUT", body: { ...values, user_id: userId } }), "los ajustes del simulador");
}

export async function listSimPlans(tenantId: string, userId: string): Promise<SimPlan[]> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId });
  return parse(planListSchema, await engineFetch(`/simulador/planes?${params}`, { tenantId }), "los planes").planes;
}

export async function getSimPlan(tenantId: string, userId: string, id: number): Promise<SimPlanDetail> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId });
  return parse(planDetailSchema, await engineFetch(`/simulador/planes/${id}?${params}`, { tenantId }), "el plan");
}

export async function createSimPlan(tenantId: string, userId: string, plan: NewPlanInput): Promise<SimPlanDetail> {
  await requireModuleData("simulador");
  return parse(planDetailSchema, await engineFetch("/simulador/planes", { tenantId, method: "POST", body: { ...plan, user_id: userId } }), "el plan");
}

export async function updateSimPlan(
  tenantId: string,
  userId: string,
  id: number,
  plan: { nombre: string; anio: number; mes_inicio: number; horizonte: number; compartido: boolean; revision: number },
): Promise<SimPlanDetail> {
  await requireModuleData("simulador");
  return parse(planDetailSchema, await engineFetch(`/simulador/planes/${id}`, { tenantId, method: "PUT", body: { ...plan, user_id: userId } }), "el plan");
}

export async function deleteSimPlan(tenantId: string, userId: string, id: number): Promise<void> {
  await requireModuleData("simulador");
  await engineFetch(`/simulador/planes/${id}/borrar`, { tenantId, method: "POST", body: { user_id: userId } });
}

/**
 * Laboratorio de un plan «a partir de Odoo»: el motor junta el punto de partida real, el plan base,
 * el escenario con las palancas y lo que explica la diferencia. Se comprueba antes que el plan es
 * visible para quien lo pide (para los demás no existe) y que parte de una empresa de Odoo.
 */
export async function getSimLab(tenantId: string, userId: string, id: number, palancas: Record<string, unknown>): Promise<Lab> {
  const plan = await getSimPlan(tenantId, userId, id);
  if (plan.origen !== "odoo" || !plan.empresa) {
    throw new EngineError("invalid", "El laboratorio parte de los datos de Odoo. Este plan se creó desde cero: crea uno a partir de Odoo para probarlo.");
  }
  const body = { empresa: plan.empresa.id, horizonte: plan.horizonte, palancas };
  return parse(labSchema, await engineFetch("/simulador/laboratorio", { tenantId, method: "POST", body }), "el laboratorio");
}
