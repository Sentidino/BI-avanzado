import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";

const catalogSchema = z.object({
  metricas: z.array(
    z.object({
      id: z.string(),
      nombre: z.string(),
      descripcion: z.string(),
      categoria: z.string(),
      unidad: z.string(),
      dimensiones: z.array(z.string()),
      filtros: z.array(z.string()),
      foto_actual: z.boolean(),
    }),
  ),
  dimensiones: z.array(z.object({ id: z.string(), nombre: z.string() })),
  lineas: z.array(z.object({ id: z.string(), nombre: z.string() }).loose()),
});

export type ReportCatalog = z.infer<typeof catalogSchema>;

/** Catálogo de métricas, dimensiones y líneas de informe: lo que un informe puede nombrar. */
export async function getCatalog(tenantId: string): Promise<ReportCatalog> {
  const parsed = catalogSchema.safeParse(await engineFetch("/catalog", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto un catálogo con formato inesperado.");
  return parsed.data;
}
