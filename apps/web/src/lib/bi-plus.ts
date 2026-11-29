import "server-only";

import {
  fiscalSchema,
  situationSchema,
  type Situation,
  recommendationsSchema,
  type Recommendations,
  taxRuleSchema,
  taxProfilesSchema,
  taxParametersSchema,
  declarationsSchema,
  boxMapsSchema,
  corporateBridgeSchema,
  taxDebtSchema,
  fiscalSummarySchema,
  applicabilitySchema,
  marginBridgeSchema,
  scenarioBasesSchema,
  scenarioListSchema,
  scenarioDetailSchema,
  scenarioVersionsSchema,
  scenarioCompareSchema,
  scenarioSensitivitySchema,
  type ScenarioSensitivity,
  type ScenarioVersions,
  type ScenarioCompare,
  type ScenarioBases,
  type ScenarioList,
  type ScenarioDetail,
  type MarginBridge,
  type Applicability,
  type FiscalSummary,
  type TaxDebt,
  type CorporateBridge,
  type BoxMaps,
  type TaxDeclarations,
  type TaxParameters,
  actionSchema,
  planSchema,
  auditSettingsSchema,
  diagnosticSchema,
  controlsSchema,
  findingDetailSchema,
  findingListSchema,
  latestRunSchema,
  runSchema,
  type AuditRun,
  type AuditSettings,
  type FiscalOverview,
  type TaxRule,
  type TaxProfiles,
  type ImprovementAction,
  type ImprovementPlan,
  type Diagnostic,
  type ControlCatalog,
  type FindingDetailData,
  type FindingList,
} from "@/lib/bi-plus-schema";
import { selectedCompany } from "@/lib/company";
import { engineFetch, EngineError } from "@/lib/engine";

import { requireModuleData } from "@/lib/scope";

export type { ControlCatalog } from "@/lib/bi-plus-schema";

export async function getControlCatalog(tenantId: string): Promise<ControlCatalog> {
  await requireModuleData("bi_plus");
  const parsed = controlsSchema.safeParse(await engineFetch("/bi-plus/controles", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto el catálogo de controles con formato inesperado.");
  return parsed.data;
}

function parse<T>(
  schema: {
    safeParse: (value: unknown) => { success: true; data: T } | { success: false };
  },
  value: unknown,
  what: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", `El motor ha devuelto ${what} con formato inesperado.`);
  return parsed.data;
}

export async function getLatestRun(tenantId: string) {
  await requireModuleData("bi_plus");
  return parse(latestRunSchema, await engineFetch("/bi-plus/ejecuciones/ultima", { tenantId }), "la última revisión");
}

export type FindingQuery = {
  estado?: string[];
  severidad?: string[];
  regla?: string[];
  orden?: string;
  pagina?: number;
};

export async function listFindings(tenantId: string, query: FindingQuery): Promise<FindingList> {
  await requireModuleData("bi_plus");
  const params = new URLSearchParams();
  for (const key of ["estado", "severidad", "regla"] as const) for (const value of query[key] ?? []) params.append(key, value);
  if (query.orden) params.set("orden", query.orden);
  if (query.pagina) params.set("pagina", String(query.pagina));
  const qs = params.size ? `?${params}` : "";
  return parse(findingListSchema, await engineFetch(`/bi-plus/hallazgos${qs}`, { tenantId }), "los hallazgos");
}

export async function getFinding(tenantId: string, id: number): Promise<FindingDetailData> {
  await requireModuleData("bi_plus");
  return parse(findingDetailSchema, await engineFetch(`/bi-plus/hallazgos/${id}`, { tenantId }), "el hallazgo");
}

export async function runAudit(tenantId: string, userId: string): Promise<AuditRun> {
  await requireModuleData("bi_plus");
  return parse(
    runSchema,
    await engineFetch("/bi-plus/ejecuciones", {
      tenantId,
      method: "POST",
      body: { user_id: userId },
      timeoutMs: 110_000,
    }),
    "la ejecución",
  );
}

export async function changeFindingState(
  tenantId: string,
  userId: string,
  id: number,
  body: { estado: string; revision: number; motivo: string | null },
): Promise<FindingDetailData> {
  await requireModuleData("bi_plus");
  return parse(
    findingDetailSchema,
    await engineFetch(`/bi-plus/hallazgos/${id}/estado`, {
      tenantId,
      method: "POST",
      body: { ...body, user_id: userId },
    }),
    "el hallazgo",
  );
}

export async function getAuditSettings(tenantId: string): Promise<AuditSettings> {
  await requireModuleData("bi_plus");
  return parse(auditSettingsSchema, await engineFetch("/bi-plus/ajustes", { tenantId }), "los ajustes de auditoría");
}

export async function saveAuditSettings(tenantId: string, userId: string, body: { materialidad: string; marco: string }): Promise<AuditSettings> {
  await requireModuleData("bi_plus");
  return parse(auditSettingsSchema, await engineFetch("/bi-plus/ajustes", { tenantId, method: "PUT", body: { ...body, user_id: userId } }), "los ajustes de auditoría");
}

export async function assignFinding(tenantId: string, userId: string, id: number, body: { revision: number; responsable_id: string | null; vence: string | null }): Promise<FindingDetailData> {
  await requireModuleData("bi_plus");
  return parse(findingDetailSchema, await engineFetch(`/bi-plus/hallazgos/${id}/asignacion`, { tenantId, method: "POST", body: { ...body, user_id: userId } }), "el hallazgo");
}

/**
 * Empresa de una consulta de BI+: la que pide la pantalla o, si no pide ninguna, la seleccionada
 * en la cabecera. BI+ siempre trabaja empresa a empresa; así arranca en la misma que el resto.
 */
async function defaultCompany(tenantId: string, empresa: number | undefined): Promise<number | undefined> {
  return empresa ?? (await selectedCompany(tenantId)) ?? undefined;
}

export type DiagnosticQuery = { empresa?: number; dias_cobro: number; dias_inventario: number; dias_pago: number };

export async function getDiagnostic(tenantId: string, query: DiagnosticQuery): Promise<Diagnostic> {
  await requireModuleData("bi_plus");
  const params = new URLSearchParams({ dias_cobro: String(query.dias_cobro), dias_inventario: String(query.dias_inventario), dias_pago: String(query.dias_pago) });
  const empresa = await defaultCompany(tenantId, query.empresa);
  if (empresa !== undefined) params.set("empresa", String(empresa));
  return parse(diagnosticSchema, await engineFetch(`/bi-plus/diagnostico?${params}`, { tenantId, timeoutMs: 30_000 }), "el diagnóstico");
}

export async function getMarginBridge(tenantId: string, empresa?: number): Promise<MarginBridge> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const query = empresa !== undefined ? `?empresa=${empresa}` : "";
  return parse(marginBridgeSchema, await engineFetch(`/bi-plus/diagnostico/margen${query}`, { tenantId, timeoutMs: 30_000 }), "el puente de margen");
}

export async function getPlan(tenantId: string): Promise<ImprovementPlan> {
  await requireModuleData("bi_plus");
  return parse(planSchema, await engineFetch("/bi-plus/plan", { tenantId }), "el plan de mejora");
}

export async function getAction(tenantId: string, id: number): Promise<ImprovementAction> {
  await requireModuleData("bi_plus");
  return parse(actionSchema, await engineFetch(`/bi-plus/plan/${id}`, { tenantId }), "la acción");
}

export type ActionInput = Record<string, string | number | null>;

export async function createAction(tenantId: string, body: ActionInput): Promise<ImprovementAction> {
  await requireModuleData("bi_plus");
  return parse(actionSchema, await engineFetch("/bi-plus/plan", { tenantId, method: "POST", body }), "la acción");
}

export async function updateAction(tenantId: string, id: number, body: ActionInput): Promise<ImprovementAction> {
  await requireModuleData("bi_plus");
  return parse(actionSchema, await engineFetch(`/bi-plus/plan/${id}`, { tenantId, method: "PUT", body }), "la acción");
}

export async function changeActionState(tenantId: string, id: number, body: ActionInput): Promise<ImprovementAction> {
  await requireModuleData("bi_plus");
  return parse(actionSchema, await engineFetch(`/bi-plus/plan/${id}/estado`, { tenantId, method: "POST", body }), "la acción");
}

export async function getFiscal(tenantId: string, empresa?: number): Promise<FiscalOverview> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  return parse(fiscalSchema, await engineFetch(`/bi-plus/fiscal${empresa === undefined ? "" : `?empresa=${empresa}`}`, { tenantId }), "la situación fiscal");
}

export async function getTaxProfiles(tenantId: string): Promise<TaxProfiles> {
  await requireModuleData("bi_plus");
  return parse(taxProfilesSchema, await engineFetch("/bi-plus/fiscal/perfiles", { tenantId }), "los perfiles fiscales");
}

export type TaxProfileInput = { empresa: number; vigente_desde: string; territorio: string | null; criterio_caja: boolean | null; sii: boolean | null; prorrata: boolean | null };

export async function saveTaxProfile(tenantId: string, userId: string, body: TaxProfileInput): Promise<TaxProfiles> {
  await requireModuleData("bi_plus");
  return parse(taxProfilesSchema, await engineFetch("/bi-plus/fiscal/perfiles", { tenantId, method: "PUT", body: { ...body, user_id: userId } }), "los perfiles fiscales");
}

export async function createTaxRule(tenantId: string, body: ActionInput): Promise<TaxRule> {
  await requireModuleData("bi_plus");
  return parse(taxRuleSchema, await engineFetch("/bi-plus/fiscal/reglas", { tenantId, method: "POST", body }), "la regla");
}

export async function verifyTaxRule(tenantId: string, userId: string, id: number, reviewer: string): Promise<TaxRule> {
  await requireModuleData("bi_plus");
  return parse(taxRuleSchema, await engineFetch(`/bi-plus/fiscal/reglas/${id}/verificar`, { tenantId, method: "POST", body: { revisor: reviewer, user_id: userId } }), "la regla");
}

export async function retireTaxRule(tenantId: string, id: number): Promise<TaxRule> {
  await requireModuleData("bi_plus");
  return parse(taxRuleSchema, await engineFetch(`/bi-plus/fiscal/reglas/${id}/retirar`, { tenantId, method: "POST" }), "la regla");
}

export async function getSituation(tenantId: string, empresa?: number): Promise<Situation> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const query = empresa === undefined ? "" : `?empresa=${empresa}`;
  return parse(situationSchema, await engineFetch(`/bi-plus/situacion${query}`, { tenantId, timeoutMs: 30_000 }), "la situación de la empresa");
}

export async function getRecommendations(tenantId: string, empresa?: number): Promise<Recommendations> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const query = empresa === undefined ? "" : `?empresa=${empresa}`;
  return parse(recommendationsSchema, await engineFetch(`/bi-plus/recomendaciones${query}`, { tenantId, timeoutMs: 30_000 }), "las recomendaciones");
}

export async function recommendationToAction(tenantId: string, id: string, empresa: number): Promise<ImprovementAction> {
  await requireModuleData("bi_plus");
  return parse(actionSchema, await engineFetch(`/bi-plus/recomendaciones/${encodeURIComponent(id)}/accion`, { tenantId, method: "POST", body: { empresa } }), "la acción");
}

export async function getTaxParameters(tenantId: string, empresa?: number): Promise<TaxParameters> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  return parse(taxParametersSchema, await engineFetch(`/bi-plus/fiscal/parametros${empresa === undefined ? "" : `?empresa=${empresa}`}`, { tenantId }), "los parámetros fiscales");
}

export async function createParameterOverride(tenantId: string, userId: string, body: ActionInput): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch("/bi-plus/fiscal/parametros/ajustes", { tenantId, method: "POST", body: { ...body, user_id: userId } });
}

export async function cancelParameterOverride(tenantId: string, userId: string, id: number): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch(`/bi-plus/fiscal/parametros/ajustes/${id}/anular`, { tenantId, method: "POST", body: { user_id: userId } });
}

export async function getDeclarations(tenantId: string, empresa?: number, ejercicio?: number): Promise<TaxDeclarations> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const params = new URLSearchParams();
  if (empresa !== undefined) params.set("empresa", String(empresa));
  if (ejercicio !== undefined) params.set("ejercicio", String(ejercicio));
  const query = params.size ? `?${params}` : "";
  return parse(declarationsSchema, await engineFetch(`/bi-plus/fiscal/declaraciones${query}`, { tenantId }), "las declaraciones");
}

export async function createDeclaration(tenantId: string, userId: string, body: Record<string, unknown>): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch("/bi-plus/fiscal/declaraciones", { tenantId, method: "POST", body: { ...body, user_id: userId } });
}

export async function cancelDeclaration(tenantId: string, userId: string, id: number, motivo: string): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch(`/bi-plus/fiscal/declaraciones/${id}/anular`, { tenantId, method: "POST", body: { motivo, user_id: userId } });
}

export async function getBoxMaps(tenantId: string): Promise<BoxMaps> {
  await requireModuleData("bi_plus");
  return parse(boxMapsSchema, await engineFetch("/bi-plus/fiscal/casillas", { tenantId }), "las casillas de las declaraciones");
}

export async function saveBoxMap(tenantId: string, userId: string, body: { modelo: string; concepto: string; casillas: string[]; cuentas: string[] | null; vigente_desde: string }): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch("/bi-plus/fiscal/casillas", { tenantId, method: "PUT", body: { ...body, user_id: userId } });
}

export async function getCorporateBridge(tenantId: string, empresa?: number, ejercicio?: number): Promise<CorporateBridge> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const params = new URLSearchParams();
  if (empresa !== undefined) params.set("empresa", String(empresa));
  if (ejercicio !== undefined) params.set("ejercicio", String(ejercicio));
  const query = params.size ? `?${params}` : "";
  return parse(corporateBridgeSchema, await engineFetch(`/bi-plus/fiscal/sociedades${query}`, { tenantId, timeoutMs: 30_000 }), "el puente del impuesto sobre sociedades");
}

export async function createAdjustment(tenantId: string, userId: string, body: Record<string, unknown>): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch("/bi-plus/fiscal/sociedades/ajustes", { tenantId, method: "POST", body: { ...body, user_id: userId } });
}

export async function cancelAdjustment(tenantId: string, userId: string, id: number, motivo: string): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch(`/bi-plus/fiscal/sociedades/ajustes/${id}/anular`, { tenantId, method: "POST", body: { motivo, user_id: userId } });
}

export async function getTaxDebt(tenantId: string, empresa?: number, ejercicio?: number): Promise<TaxDebt> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const params = new URLSearchParams();
  if (empresa !== undefined) params.set("empresa", String(empresa));
  if (ejercicio !== undefined) params.set("ejercicio", String(ejercicio));
  const query = params.size ? `?${params}` : "";
  return parse(taxDebtSchema, await engineFetch(`/bi-plus/fiscal/deuda${query}`, { tenantId }), "la deuda tributaria");
}

export async function createDebtEvent(tenantId: string, userId: string, body: Record<string, unknown>): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch("/bi-plus/fiscal/deuda/eventos", { tenantId, method: "POST", body: { ...body, user_id: userId } });
}

export async function cancelDebtEvent(tenantId: string, userId: string, id: number, motivo: string): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch(`/bi-plus/fiscal/deuda/eventos/${id}/anular`, { tenantId, method: "POST", body: { motivo, user_id: userId } });
}

export async function getFiscalSummary(tenantId: string, empresa?: number, ejercicio?: number): Promise<FiscalSummary> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const params = new URLSearchParams();
  if (empresa !== undefined) params.set("empresa", String(empresa));
  if (ejercicio !== undefined) params.set("ejercicio", String(ejercicio));
  const query = params.size ? `?${params}` : "";
  return parse(fiscalSummarySchema, await engineFetch(`/bi-plus/fiscal/resumen${query}`, { tenantId, timeoutMs: 30_000 }), "la situación fiscal");
}

export async function getApplicability(tenantId: string, empresa?: number): Promise<Applicability> {
  empresa = await defaultCompany(tenantId, empresa);
  await requireModuleData("bi_plus");
  const query = empresa !== undefined ? `?empresa=${empresa}` : "";
  return parse(applicabilitySchema, await engineFetch(`/bi-plus/fiscal/aplicabilidad${query}`, { tenantId, timeoutMs: 30_000 }), "la aplicabilidad fiscal");
}

export async function listScenarioBases(tenantId: string): Promise<ScenarioBases> {
  await requireModuleData("bi_plus");
  return parse(scenarioBasesSchema, await engineFetch("/bi-plus/escenarios/bases", { tenantId }), "las bases de escenarios");
}

export async function listScenarios(tenantId: string): Promise<ScenarioList> {
  await requireModuleData("bi_plus");
  return parse(scenarioListSchema, await engineFetch("/bi-plus/escenarios", { tenantId }), "los escenarios");
}

export async function getScenario(tenantId: string, id: number, version?: number): Promise<ScenarioDetail> {
  await requireModuleData("bi_plus");
  const query = version !== undefined ? `?version=${version}` : "";
  return parse(scenarioDetailSchema, await engineFetch(`/bi-plus/escenarios/${id}${query}`, { tenantId, timeoutMs: 30_000 }), "el escenario");
}

export async function listScenarioVersions(tenantId: string, id: number): Promise<ScenarioVersions> {
  await requireModuleData("bi_plus");
  return parse(scenarioVersionsSchema, await engineFetch(`/bi-plus/escenarios/${id}/versiones`, { tenantId }), "las versiones del escenario");
}

export async function addScenarioVersion(tenantId: string, userId: string, id: number, body: Record<string, unknown>): Promise<ScenarioDetail> {
  await requireModuleData("bi_plus");
  return parse(scenarioDetailSchema, await engineFetch(`/bi-plus/escenarios/${id}/versiones`, { tenantId, method: "POST", body: { ...body, user_id: userId }, timeoutMs: 60_000 }), "la revisión del escenario");
}

export async function cloneScenario(tenantId: string, userId: string, id: number, body: Record<string, unknown>): Promise<ScenarioDetail> {
  await requireModuleData("bi_plus");
  return parse(scenarioDetailSchema, await engineFetch(`/bi-plus/escenarios/${id}/clonar`, { tenantId, method: "POST", body: { ...body, user_id: userId }, timeoutMs: 60_000 }), "la copia del escenario");
}

/** `refs`: «3» (última versión) o «3:2» (versión 2 del escenario 3). */
export async function compareScenarios(tenantId: string, refs: string[]): Promise<ScenarioCompare> {
  await requireModuleData("bi_plus");
  const params = new URLSearchParams();
  for (const ref of refs) params.append("ref", ref);
  return parse(scenarioCompareSchema, await engineFetch(`/bi-plus/escenarios/comparar?${params}`, { tenantId, timeoutMs: 30_000 }), "la comparación de escenarios");
}

export async function createScenarioBase(tenantId: string, userId: string, body: ActionInput): Promise<void> {
  await requireModuleData("bi_plus");
  await engineFetch("/bi-plus/escenarios/bases", { tenantId, method: "POST", body: { ...body, user_id: userId }, timeoutMs: 60_000 });
}

export async function createScenario(tenantId: string, userId: string, body: Record<string, unknown>): Promise<ScenarioDetail> {
  await requireModuleData("bi_plus");
  return parse(scenarioDetailSchema, await engineFetch("/bi-plus/escenarios", { tenantId, method: "POST", body: { ...body, user_id: userId }, timeoutMs: 60_000 }), "el escenario");
}

export async function getScenarioSensitivity(tenantId: string, id: number, query: { x: string; y?: string; metrica: string; version?: number }): Promise<ScenarioSensitivity> {
  await requireModuleData("bi_plus");
  const params = new URLSearchParams({ x: query.x, metrica: query.metrica });
  if (query.y) params.set("y", query.y);
  if (query.version !== undefined) params.set("version", String(query.version));
  return parse(scenarioSensitivitySchema, await engineFetch(`/bi-plus/escenarios/${id}/sensibilidad?${params}`, { tenantId, timeoutMs: 60_000 }), "la sensibilidad del escenario");
}
