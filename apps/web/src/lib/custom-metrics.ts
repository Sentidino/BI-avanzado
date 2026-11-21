import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";

/** Métricas a medida del cliente. Las valida y las guarda el motor; aquí solo se piden. */
const calcSchema = z.union([
  z.object({ tipo: z.literal("formula"), expresion: z.string() }),
  z.object({ tipo: z.literal("filtrada"), metrica: z.string(), filtros: z.record(z.string(), z.array(z.union([z.number(), z.string()]))) }),
]);

const customSchema = z.array(
  z.object({
    id: z.string(),
    nombre: z.string(),
    descripcion: z.string(),
    categoria: z.string(),
    unidad: z.string(),
    sentido: z.string(),
    calculo: calcSchema,
    formula: z.string(),
  }),
);

export type CustomMetric = z.infer<typeof customSchema>[number];

export type CustomMetricInput = {
  nombre: string;
  descripcion: string;
  categoria: string;
  unidad: string;
  sentido: string;
  tipo: "formula" | "filtrada";
  expresion?: string;
  metrica?: string;
  filtros?: Record<string, number[]>;
};

export async function listCustomMetrics(tenantId: string): Promise<CustomMetric[]> {
  const parsed = customSchema.safeParse(await engineFetch("/metrics/custom", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto métricas a medida con formato inesperado.");
  return parsed.data;
}

/** Guarda una métrica a medida. Si no es válida, el motor explica por qué (EngineError «rejected»). */
export async function saveCustomMetric(tenantId: string, id: string, input: CustomMetricInput): Promise<void> {
  await engineFetch(`/metrics/custom/${encodeURIComponent(id)}`, { method: "PUT", tenantId, body: input });
}

export async function deleteCustomMetric(tenantId: string, id: string): Promise<void> {
  await engineFetch(`/metrics/custom/${encodeURIComponent(id)}`, { method: "DELETE", tenantId });
}
