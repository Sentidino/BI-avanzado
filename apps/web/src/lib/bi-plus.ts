import "server-only";

import { controlsSchema, type ControlCatalog } from "@/lib/bi-plus-schema";
import { engineFetch, EngineError } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";

export type { ControlCatalog } from "@/lib/bi-plus-schema";

export async function getControlCatalog(tenantId: string): Promise<ControlCatalog> {
  await requireModuleData("bi_plus");
  const parsed = controlsSchema.safeParse(await engineFetch("/bi-plus/controles", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto el catálogo de controles con formato inesperado.");
  return parsed.data;
}
