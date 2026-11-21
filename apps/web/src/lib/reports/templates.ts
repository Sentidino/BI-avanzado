import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";

/** Plantillas por sector (packages/catalog/plantillas): informes y métricas de partida. */
const templatesSchema = z.array(
  z.object({
    id: z.string(),
    nombre: z.string(),
    descripcion: z.string(),
    metricas: z.array(z.object({ id: z.string(), nombre: z.string() })),
    // Configuraciones de informe sin validar: se validan una a una al aplicar la plantilla.
    informes: z.array(z.unknown()),
  }),
);

export type SectorTemplate = z.infer<typeof templatesSchema>[number];

export async function listTemplates(tenantId: string): Promise<SectorTemplate[]> {
  const parsed = templatesSchema.safeParse(await engineFetch("/templates", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto plantillas con formato inesperado.");
  return parsed.data;
}

/** Crea en el cliente las métricas a medida de la plantilla. */
export async function applyTemplateMetrics(tenantId: string, templateId: string): Promise<void> {
  await engineFetch(`/templates/${encodeURIComponent(templateId)}/metrics`, { method: "POST", tenantId });
}
