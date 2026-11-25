import { z } from "zod";

import { DATA_NEEDS } from "@/lib/bi-plus-labels";

/** Catálogo de controles de Sentidiño BI+ con el corte de datos del cliente, tal como lo da el motor. */
export const controlsSchema = z.object({
  version: z.number(),
  familias: z.array(z.object({ id: z.string(), nombre: z.string(), datos: z.partialRecord(z.enum(DATA_NEEDS), z.number()) })),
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
  resumen: z.object({ total: z.number(), implementados: z.number(), datos: z.partialRecord(z.enum(DATA_NEEDS), z.number()) }),
  corte: z.object({ sincronizacion_id: z.number().nullable(), fin: z.string().nullable(), cuadre_correcto: z.boolean() }),
});
export type ControlCatalog = z.infer<typeof controlsSchema>;
