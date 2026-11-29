import "server-only";

import { cache } from "react";
import { z } from "zod";

import { selectedCompany } from "@/lib/company";
import { EngineError, engineFetch } from "@/lib/engine";
import { DATA_MODULES, moduleDenied, moduleOfCategory, type Module } from "@/lib/modules";
import { currentModules, currentScope, scopedFilters } from "@/lib/scope";

/** Valor de una métrica: texto decimal exacto, o null si no se puede calcular. */
const amount = z.string().nullable();

const rowSchema = z.object({
  periodo: z.string().nullable(),
  dimensiones: z.record(
    z.string(),
    z.object({ id: z.union([z.number(), z.string()]).nullable(), nombre: z.string() }),
  ),
  valores: z.record(z.string(), amount),
  comparacion: z.record(z.string(), amount).optional(),
  variacion: z
    .record(z.string(), z.object({ absoluta: amount, porcentaje: amount }))
    .optional(),
});

const querySchema = z.object({
  filas: z.array(rowSchema),
  metadatos: z.object({
    metricas: z.record(
      z.string(),
      z.object({
        nombre: z.string(),
        unidad: z.enum(["moneda", "porcentaje", "dias", "unidades", "veces"]),
        sentido: z.enum(["sube_bueno", "sube_malo", "neutro"]),
        formula: z.string(),
        foto_actual: z.boolean(),
      }),
    ),
    dimensiones: z.record(z.string(), z.string()),
    periodo: z.object({ desde: z.string(), hasta: z.string() }),
    comparacion: z.string().nullable(),
    periodo_comparacion: z.object({ desde: z.string(), hasta: z.string() }).nullable(),
    granularidad: z.string().nullable(),
    ultima_sincronizacion: z.string().nullable(),
    fiable: z.boolean(),
    truncado: z.boolean(),
    consultas: z.array(z.string()),
  }),
});

export type QueryRow = z.infer<typeof rowSchema>;
export type QueryResult = z.infer<typeof querySchema>;

/** Lo único que se le puede pedir al motor: métricas del catálogo, nunca SQL. */
export type MetricQuery = {
  metricas: string[];
  periodo: { desde: string; hasta: string };
  dimensiones?: string[];
  filtros?: Record<string, (number | string)[]>;
  comparacion?: "periodo_anterior" | "anio_anterior" | "acumulado_ejercicio";
  granularidad?: "mes" | "trimestre" | "anio";
  orden?: { por: string; sentido?: "asc" | "desc" };
  limite?: number;
};

const mappingSchema = z.object({
  sin_asignar: z.number(),
  lineas: z.array(z.object({ id: z.string(), nombre: z.string(), grupo: z.string() })),
  cuentas: z.array(
    z.object({
      id: z.number(),
      codigo: z.string().nullable(),
      nombre: z.string().nullable(),
      linea: z.string().nullable(),
      origen: z.string().nullable(),
      linea_por_defecto: z.string().nullable(),
      apuntes: z.number(),
    }),
  ),
});

export type AccountMapping = z.infer<typeof mappingSchema>;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new EngineError("invalid", "El motor ha devuelto datos con formato inesperado.");
  }
  return parsed.data;
}

/** Lo que hay que saber de cada métrica antes de pedirla. Una lectura del catálogo por petición. */
export const catalogInfo = cache(async (tenantId: string): Promise<{ filters: Map<string, string[]>; snapshots: Set<string>; modules: Map<string, Module> }> => {
  const catalog = (await engineFetch("/catalog", { tenantId })) as {
    metricas?: { id: string; filtros: string[]; foto_actual: boolean; categoria?: string }[];
  };
  const metrics = catalog.metricas ?? [];
  return {
    filters: new Map(metrics.map((metric) => [metric.id, metric.filtros])),
    // Fotos de hoy (pendiente de cobro, inventario…): no admiten comparación ni evolución.
    snapshots: new Set(metrics.filter((metric) => metric.foto_actual).map((metric) => metric.id)),
    // Cada métrica pertenece a un módulo: las comerciales al CRM y el resto a Finanzas.
    modules: new Map(metrics.map((metric) => [metric.id, moduleOfCategory(metric.categoria)])),
  };
});

export const COMPANY_MESSAGE = "Esta cifra no se puede limitar a una empresa. Elige «Todas las empresas» arriba para verla.";

/**
 * Única puerta a las cifras. Aquí se aplica el ámbito de datos del usuario: quien solo ve su
 * cartera comercial recibe todo filtrado por ella, o un rechazo si la métrica no lo admite.
 */
export async function queryMetrics(tenantId: string, query: MetricQuery): Promise<QueryResult> {
  // Primero el módulo: quien no ve Finanzas no recibe ni una cifra contable, tampoco por el asistente.
  const allowed = await currentModules();
  // Con todos los módulos que tienen métricas no hace falta mirar a cuál pertenece cada una.
  if (DATA_MODULES.some((module) => !allowed.includes(module))) {
    const { modules } = await catalogInfo(tenantId);
    for (const metric of query.metricas) {
      const owner = modules.get(metric) ?? "finanzas";
      if (!allowed.includes(owner)) throw new EngineError("restricted", moduleDenied(owner));
    }
  }
  const scope = await currentScope();
  let body = query;
  if (scope.comercial) {
    const { filters } = await catalogInfo(tenantId);
    body = { ...query, filtros: scopedFilters(scope, query.metricas, query.filtros, (metric) => filters.get(metric)) };
  }
  // Con varias empresas se enseña una cada vez: la seleccionada manda sobre la que pida la consulta.
  const company = await selectedCompany(tenantId);
  if (company !== null) {
    const { filters } = await catalogInfo(tenantId);
    // Una cifra que no se puede limitar a una empresa no se enseña como si fuera de ella.
    if (!query.metricas.every((metric) => filters.get(metric)?.includes("empresa"))) throw new EngineError("restricted", COMPANY_MESSAGE);
    body = { ...body, filtros: { ...body.filtros, empresa: [company] } };
  }
  return parse(querySchema, await engineFetch("/query", { method: "POST", tenantId, body, timeoutMs: 30_000 }));
}

export async function getAccountMapping(tenantId: string): Promise<AccountMapping> {
  return parse(mappingSchema, await engineFetch("/mapping", { tenantId }));
}

export async function setAccountLine(
  tenantId: string,
  accountId: number,
  line: string | null,
): Promise<void> {
  await engineFetch(`/mapping/${accountId}`, { method: "PUT", tenantId, body: { linea: line } });
}

export async function resetAccountLine(tenantId: string, accountId: number): Promise<void> {
  await engineFetch(`/mapping/${accountId}`, { method: "DELETE", tenantId });
}
