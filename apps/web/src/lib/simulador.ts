import "server-only";

import { engineFetch, EngineError } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";
import { requireRole } from "@/lib/session";
import { labSchema, type Lab } from "@/lib/simulador-lab";
import { budgetSchema, variancesSchema, type Budget, type Variances } from "@/lib/simulador-budget";
import { compareSchema, scenarioListSchema, scenarioSchema, type Compare, type Scenario, type ScenarioList } from "@/lib/simulador-scenarios";
import { spreadSchema, tableImportSchema, tableViewSchema, type Grid, type TableImport, type TableView } from "@/lib/simulador-table";
import { contentSchema, previewSchema, referenceSchema, type Preview, type PlanContentResponse, type Reference } from "@/lib/simulador-wizard";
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
export async function getSimLab(
  tenantId: string,
  userId: string,
  id: number,
  palancas: Record<string, unknown>,
  saved = false,
): Promise<Lab> {
  const plan = await getSimPlan(tenantId, userId, id);
  if (saved) {
    // El plan que el usuario ha rellenado en el asistente (puede no tener empresa de Odoo).
    const body = { plan_id: id, user_id: userId, palancas };
    return parse(labSchema, await engineFetch("/simulador/laboratorio", { tenantId, method: "POST", body }), "el laboratorio");
  }
  if (plan.origen !== "odoo" || !plan.empresa) {
    throw new EngineError("invalid", "Este plan se creó desde cero y todavía no tiene contenido: rellénalo con el asistente para probar escenarios.");
  }
  const body = { empresa: plan.empresa.id, horizonte: plan.horizonte, palancas };
  return parse(labSchema, await engineFetch("/simulador/laboratorio", { tenantId, method: "POST", body }), "el laboratorio");
}

// ------------------------------------------------------------------------------------ asistente

/** Lo que el asistente ha rellenado en el plan, con el origen de cada valor y los avisos. */
export async function getSimContent(tenantId: string, userId: string, id: number): Promise<PlanContentResponse> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId });
  return parse(contentSchema, await engineFetch(`/simulador/planes/${id}/contenido?${params}`, { tenantId }), "el contenido del plan");
}

export async function saveSimContent(
  tenantId: string,
  userId: string,
  id: number,
  content: { revision: number; plan: Record<string, unknown>; origenes: Record<string, string>; pasos: number[] },
): Promise<PlanContentResponse> {
  await requireModuleData("simulador");
  return parse(contentSchema, await engineFetch(`/simulador/planes/${id}/contenido`, { tenantId, method: "PUT", body: { ...content, user_id: userId } }), "el contenido del plan");
}

export async function fillSimContentFromOdoo(tenantId: string, userId: string, id: number, revision: number, replace: boolean): Promise<PlanContentResponse> {
  await requireModuleData("simulador");
  const body = { user_id: userId, revision, reemplazar: replace };
  return parse(contentSchema, await engineFetch(`/simulador/planes/${id}/contenido/desde-odoo`, { tenantId, method: "POST", body }), "el contenido del plan");
}

/** Lo real de los últimos 12 meses con el periodo del plan (solo planes a partir de Odoo). */
export async function getSimReference(tenantId: string, userId: string, id: number): Promise<Reference> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId });
  return parse(referenceSchema, await engineFetch(`/simulador/planes/${id}/referencia?${params}`, { tenantId }), "los datos reales");
}

/** Simula el plan que se está rellenando, sin guardarlo, y pide sus avisos de coherencia. */
export async function previewSimPlan(tenantId: string, plan: Record<string, unknown>, referencia: Record<string, unknown> | null): Promise<Preview> {
  await requireModuleData("simulador");
  const simulacion = await engineFetch("/simulador/simular", { tenantId, method: "POST", body: { plan, palancas: {} } });
  const coherencia = await engineFetch("/simulador/coherencia", { tenantId, method: "POST", body: { plan, ...(referencia ? { referencia } : {}) } });
  return parse(previewSchema, { simulacion, coherencia }, "la simulación del plan");
}

// ----------------------------------------------------------------------------- tabla mes a mes

/** Las ventas y los gastos fijos del plan, mes a mes, tal como se simulan. No guarda nada. */
export async function simTableView(tenantId: string, plan: Record<string, unknown>): Promise<TableView> {
  await requireModuleData("simulador");
  return parse(tableViewSchema, await engineFetch("/simulador/tabla/vista", { tenantId, method: "POST", body: { plan } }), "la tabla del plan");
}

/** Valida una tabla subida o pegada (solo el texto de las celdas) con un mensaje por celda mala. */
export async function simTableImport(tenantId: string, plan: Record<string, unknown>, filas: Grid): Promise<TableImport> {
  await requireModuleData("simulador");
  return parse(tableImportSchema, await engineFetch("/simulador/tabla/importar", { tenantId, method: "POST", body: { plan, filas } }), "la validación de la tabla");
}

/** Reparte un total entre meses en céntimos exactos, a partes iguales o con unos pesos. */
export async function simSpread(tenantId: string, total: string, meses: number, pesos: string[] | null): Promise<string[]> {
  await requireModuleData("simulador");
  const body = { total, meses, ...(pesos ? { pesos } : {}) };
  return parse(spreadSchema, await engineFetch("/simulador/tabla/repartir", { tenantId, method: "POST", body }), "el reparto").valores;
}

/**
 * Laboratorio con el plan que corresponda: el que el usuario rellenó en el asistente si tiene
 * contenido y, si no, el real de Odoo. Lo usa la ayuda con Claude, que no sabe cuál es cuál.
 */
export async function getSimLabForPlan(tenantId: string, userId: string, id: number, palancas: Record<string, unknown>): Promise<Lab> {
  const content = await getSimContent(tenantId, userId, id);
  return getSimLab(tenantId, userId, id, palancas, content.contenido !== null);
}

/** ¿Tiene el cliente activada la ayuda con Claude en el simulador (Ajustes → Simulador)? */
export async function simHelpEnabled(tenantId: string): Promise<boolean> {
  return (await getSimSettings(tenantId)).ayuda_claude;
}

// ------------------------------------------------------------------------------------ escenarios

/** Los escenarios guardados de un plan, con si siguen vigentes. Quien ve el plan los ve. */
export async function listSimScenarios(tenantId: string, userId: string, planId: number): Promise<ScenarioList> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId });
  return parse(scenarioListSchema, await engineFetch(`/simulador/planes/${planId}/escenarios?${params}`, { tenantId }), "los escenarios");
}

/** Guarda un escenario con un nombre. Solo el dueño del plan; el motor valida las palancas enteras. */
export async function saveSimScenario(tenantId: string, userId: string, planId: number, nombre: string, palancas: Record<string, unknown>): Promise<Scenario> {
  await requireModuleData("simulador");
  const body = { user_id: userId, nombre, palancas };
  return parse(scenarioSchema, await engineFetch(`/simulador/planes/${planId}/escenarios`, { tenantId, method: "POST", body }), "el escenario");
}

/** Prudente, base y optimista a partir de un margen de volumen. Devuelve la lista entera. */
export async function quickSimScenarios(tenantId: string, userId: string, planId: number, margenPct: string): Promise<ScenarioList> {
  await requireModuleData("simulador");
  const body = { user_id: userId, margen_pct: margenPct };
  return parse(scenarioListSchema, await engineFetch(`/simulador/planes/${planId}/escenarios/rapidos`, { tenantId, method: "POST", body }), "los escenarios");
}

export async function deleteSimScenario(tenantId: string, userId: string, id: number): Promise<void> {
  await requireModuleData("simulador");
  await engineFetch(`/simulador/escenarios/${id}/borrar`, { tenantId, method: "POST", body: { user_id: userId } });
}

/** De 2 a 3 escenarios del mismo plan, recalculados con el plan actual, frente al primero. */
export async function compareSimScenarios(tenantId: string, userId: string, ids: number[]): Promise<Compare> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId });
  for (const id of ids) params.append("ref", String(id));
  return parse(compareSchema, await engineFetch(`/simulador/comparar?${params}`, { tenantId }), "la comparación");
}

// ----------------------------------------------------------------------------------- presupuesto

/** Aprueba un plan como presupuesto: el motor congela una copia. Solo su dueño. */
export async function approveSimPlan(tenantId: string, userId: string, id: number): Promise<Budget> {
  await requireModuleData("simulador");
  return parse(budgetSchema, await engineFetch(`/simulador/planes/${id}/aprobar`, { tenantId, method: "POST", body: { user_id: userId } }), "el presupuesto");
}

/** El presupuesto congelado de un plan visible, o `aprobado: false` si aún no lo es. */
export async function getSimBudget(tenantId: string, userId: string, id: number): Promise<Budget> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId });
  return parse(budgetSchema, await engineFetch(`/simulador/planes/${id}/presupuesto?${params}`, { tenantId }), "el presupuesto");
}

/** Cada mes cerrado frente al presupuesto, por bloque, con frases y previsión actualizada. */
export async function getSimVariances(tenantId: string, userId: string, id: number, cut?: string): Promise<Variances> {
  await requireModuleData("simulador");
  const params = new URLSearchParams({ usuario: userId, ...(cut ? { corte: cut } : {}) });
  return parse(variancesSchema, await engineFetch(`/simulador/planes/${id}/desviaciones?${params}`, { tenantId }), "las desviaciones");
}
