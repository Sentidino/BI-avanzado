import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";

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

export async function queryMetrics(tenantId: string, query: MetricQuery): Promise<QueryResult> {
  return parse(
    querySchema,
    await engineFetch("/query", { method: "POST", tenantId, body: query, timeoutMs: 30_000 }),
  );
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
