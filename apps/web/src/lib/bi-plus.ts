import "server-only";

import { z } from "zod";

import { DATA_NEEDS } from "@/lib/bi-plus-labels";
import { engineFetch, EngineError } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";

/** Catálogo de controles de Sentidiño BI+ con el corte de datos del cliente, tal como lo da el motor. */
const controlsSchema = z.object({
  version: z.number(),
  familias: z.array(z.object({ id: z.string(), nombre: z.string(), datos: z.record(z.enum(DATA_NEEDS), z.number()) })),
  controles: z.array(
    z.object({
      id: z.string(),
      familia: z.string(),
      nombre: z.string(),
      datos: z.enum(DATA_NEEDS),
      fuentes: z.array(z.string()),
      nota: z.string().nullable().optional(),
      estado: z.literal("no_implementado"),
    }),
  ),
  resumen: z.object({ total: z.number(), implementados: z.number(), datos: z.record(z.enum(DATA_NEEDS), z.number()) }),
  corte: z.object({ sincronizacion_id: z.number().nullable(), fin: z.string().nullable(), cuadre_correcto: z.boolean() }),
});
export type ControlCatalog = z.infer<typeof controlsSchema>;

export async function getControlCatalog(tenantId: string): Promise<ControlCatalog> {
  await requireModuleData("bi_plus");
  const parsed = controlsSchema.safeParse(await engineFetch("/bi-plus/controles", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto el catálogo de controles con formato inesperado.");
  return parsed.data;
}
