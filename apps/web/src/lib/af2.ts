import "server-only";

import { z } from "zod";

import { packageSchema, type Af2Package } from "@/lib/af2-package";
import type { Explanation } from "@/lib/af2-explanation";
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

const SECCIONES = ["answer", "fact", "hypothesis", "action", "limit", "chart", "follow_up"] as const;
const TIPOS = ["observado", "declarado", "estimado", "hipotesis"] as const;
const VEREDICTOS = ["pass", "revise", "insufficient"] as const;

const storedSchema = z.object({
  narracion: z
    .object({
      narracion_id: z.string(),
      run_id: z.string(),
      estado: z.enum(["ok", "partial", "missing"]),
      grafica: z.string().nullable(),
      fuente: z.enum(["ia", "plantilla"]),
      aviso: z.string().nullable(),
      creado: z.string(),
      afirmaciones: z.array(
        z.object({
          seccion: z.enum(SECCIONES),
          tipo: z.enum(TIPOS),
          texto: z.string(),
          fact_ids: z.array(z.string()),
          evidence_ids: z.array(z.string()),
          veredicto: z.enum(VEREDICTOS),
          motivo: z.string().nullable(),
        }),
      ),
    })
    .nullable(),
});

/** Una explicación guardada de una ejecución, con su fecha. Null si nunca se ha pedido. */
export type StoredExplanation = Explanation & { creado: string; narracion_id: string };

/**
 * La última explicación guardada de una ejecución: se lee sin volver a llamar a la IA. Así
 * recargar la pantalla no paga otra vez ni cambia el texto.
 */
export async function getStoredExplanation(tenantId: string, runId: string): Promise<StoredExplanation | null> {
  await guard();
  const parsed = storedSchema.safeParse(await engineFetch(`/af2/run/${runId}/narracion`, { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto la explicación con formato inesperado.");
  const stored = parsed.data.narracion;
  if (!stored) return null;
  return {
    narracion_id: stored.narracion_id,
    creado: stored.creado,
    fuente: stored.fuente,
    aviso: stored.aviso,
    estado: stored.estado,
    grafica: stored.grafica,
    afirmaciones: stored.afirmaciones,
  };
}

/** Guarda una explicación verificada. El motor vuelve a comprobar cada referencia antes de guardarla. */
export async function storeExplanation(tenantId: string, userId: string, runId: string, explanation: Explanation): Promise<string> {
  await guard();
  const saved = z.object({ narracion_id: z.string() }).safeParse(
    await engineFetch(`/af2/run/${runId}/narracion`, {
      tenantId,
      method: "POST",
      body: {
        user_id: userId,
        estado: explanation.estado,
        fuente: explanation.fuente,
        aviso: explanation.aviso,
        grafica: explanation.grafica,
        afirmaciones: explanation.afirmaciones,
      },
    }),
  );
  if (!saved.success) throw new EngineError("invalid", "El motor no ha confirmado la explicación guardada.");
  return saved.data.narracion_id;
}

const statementSchema = z.object({
  id: z.string(),
  texto: z.string(),
  magnitud: z.string().nullable(),
  unidad: z.enum(["moneda", "dias", "fecha"]).nullable(),
  fecha_referida: z.string().nullable(),
  alcance: z.enum(["conversacion", "propuesta_memoria"]),
  creado: z.string(),
});

export type Statement = z.infer<typeof statementSchema>;

/** Lo que la persona ha dicho sobre un análisis. Son datos suyos: nunca cambian las cifras de Odoo. */
export async function listStatements(tenantId: string, runId: string): Promise<Statement[]> {
  await guard();
  const parsed = z.object({ declaraciones: z.array(statementSchema) }).safeParse(await engineFetch(`/af2/run/${runId}/declaraciones`, { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto las declaraciones con formato inesperado.");
  return parsed.data.declaraciones;
}

export type StatementRequest = {
  texto: string;
  magnitud: string | null;
  unidad: "moneda" | "dias" | "fecha" | null;
  fecha_referida: string | null;
  alcance: "conversacion" | "propuesta_memoria";
};

/** Guarda una declaración. El motor rechaza lo incoherente; ninguna cifra del análisis cambia. */
export async function storeStatement(tenantId: string, userId: string, runId: string, request: StatementRequest): Promise<Statement> {
  await guard();
  const saved = statementSchema.safeParse(await engineFetch(`/af2/run/${runId}/declaraciones`, { tenantId, method: "POST", body: { user_id: userId, ...request } }));
  if (!saved.success) throw new EngineError("invalid", "El motor no ha confirmado la declaración guardada.");
  return saved.data;
}

/**
 * Guarda una simulación como conjunto de supuestos de la copia. No toca Odoo ni el análisis abierto.
 * El motor lo guarda con su identificador: el escenario con el cambio se calcula con ese conjunto.
 */
export async function createAssumptionSet(
  tenantId: string,
  userId: string,
  companyId: number,
  name: string,
  moves: { tipo: "mover"; clave: string; a_fecha: string; importe: string | null }[],
): Promise<number> {
  await guard();
  const saved = z.object({ id: z.number() }).safeParse(
    await engineFetch("/af2/supuestos", { tenantId, method: "POST", body: { empresa: companyId, nombre: name, supuestos: moves, user_id: userId } }),
  );
  if (!saved.success) throw new EngineError("invalid", "El motor no ha confirmado la simulación guardada.");
  return saved.data.id;
}
