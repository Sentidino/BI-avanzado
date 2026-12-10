import "server-only";

import { z } from "zod";

import { packageSchema, type Af2Package } from "@/lib/af2-package";
import { EngineError, engineFetch } from "@/lib/engine";
import { liquidityCompany, type LiquidityCompany } from "@/lib/liquidity";
import { currentScope, requireModuleData, restricted } from "@/lib/scope";

/** Lo que se fija: la definición de la consulta y su última ejecución válida. Nunca texto del modelo. */
const pinSchema = z.object({
  id: z.string().uuid(),
  empresa_id: z.number(),
  plantilla: z.string(),
  titulo: z.string(),
  pregunta: z.string(),
  definicion: z.object({
    cutoff: z.object({ mode: z.enum(["latest_valid_cutoff", "fixed"]), date: z.string().optional() }),
    query: z.object({ chart: z.enum(["line", "table"]), assumption_set_version: z.string() }),
  }),
  revision: z.number(),
  creado: z.string(),
  actualizado: z.string(),
  /** null: todavía no se ha podido calcular ninguna vez. */
  resultado: packageSchema.nullable(),
  /** Por qué ha fallado el último cálculo. El resultado anterior, si lo había, se conserva. */
  error: z.string().nullable(),
});

export type Af2Pin = z.infer<typeof pinSchema>;

const listSchema = z.object({ consultas: z.array(pinSchema), maximo: z.number() });

/**
 * Los análisis financieros son de toda la empresa (caja, bancos, deuda): no se pueden limitar a
 * una cartera comercial, así que un usuario con ese ámbito no los ve.
 */
async function guard(): Promise<void> {
  await requireModuleData("finanzas");
  if ((await currentScope()).comercial) throw restricted();
}

function parsePackage(value: unknown): Af2Package {
  const parsed = packageSchema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto un análisis con formato inesperado.");
  return parsed.data;
}

function parsePin(value: unknown): Af2Pin {
  const parsed = pinSchema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto una consulta fijada con formato inesperado.");
  return parsed.data;
}

/** Un análisis es siempre de UNA empresa: la única de Odoo o la elegida en la cabecera. */
export async function analysisCompany(tenantId: string): Promise<LiquidityCompany> {
  return liquidityCompany(tenantId);
}

/**
 * Ejecuta una plantilla de cálculo para una empresa. El cálculo lo hace el motor, sin IA; si los
 * datos no han cambiado devuelve la misma ejecución, así que recargar la página no la duplica.
 */
export async function runAnalysis(tenantId: string, userId: string, companyId: number, template: string, params: Record<string, unknown> = {}): Promise<Af2Package> {
  await guard();
  return parsePackage(await engineFetch("/af2/run", { tenantId, method: "POST", body: { plantilla: template, empresa: companyId, parametros: params, user_id: userId } }));
}

/** Una ejecución ya hecha, tal como se calculó: no se recalcula ni cambia. */
export async function getAnalysisRun(tenantId: string, runId: string): Promise<Af2Package> {
  await guard();
  return parsePackage(await engineFetch(`/af2/run/${runId}`, { tenantId }));
}

/** Consultas fijadas del usuario, con su último resultado. No ejecuta nada. */
export async function listAnalysisPins(tenantId: string, userId: string): Promise<Af2Pin[]> {
  await guard();
  const parsed = listSchema.safeParse(await engineFetch(`/af2/pins?usuario=${userId}`, { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto las consultas fijadas con formato inesperado.");
  return parsed.data.consultas;
}

/** Sin `pregunta`, el motor guarda la de la plantilla. */
export type PinRequest = { clave: string; empresa: number; plantilla: string; titulo: string; pregunta?: string };

/** Fija una consulta en el panel del usuario. Repetir la misma clave devuelve la misma tarjeta. */
export async function addAnalysisPin(tenantId: string, userId: string, request: PinRequest): Promise<Af2Pin> {
  await guard();
  return parsePin(await engineFetch("/af2/pins", { tenantId, method: "POST", body: { ...request, user_id: userId } }));
}

/** Vuelve a calcular con los datos de ahora. Si falla, la tarjeta conserva lo anterior y dice por qué. */
export async function refreshAnalysisPin(tenantId: string, userId: string, id: string): Promise<Af2Pin> {
  await guard();
  return parsePin(await engineFetch(`/af2/pins/${id}/refresh`, { tenantId, method: "POST", body: { user_id: userId } }));
}

export async function removeAnalysisPin(tenantId: string, userId: string, id: string): Promise<void> {
  await guard();
  await engineFetch(`/af2/pins/${id}?usuario=${userId}`, { tenantId, method: "DELETE" });
}
