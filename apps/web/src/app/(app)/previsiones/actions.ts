"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { recomputeForecasts } from "@/lib/forecasts";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type RecomputeState = { ok: boolean; message: string } | null;

/** Rehace las previsiones ahora, sin esperar a la siguiente sincronización. */
export async function recompute(): Promise<RecomputeState> {
  const user = await requireRole("cliente_admin");
  try {
    await recomputeForecasts(user.tenantId);
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "previsiones.recalcular",
    entity: "forecasts",
    ip: await clientIp(),
  });
  revalidatePath("/previsiones");
  return { ok: true, message: "Previsiones recalculadas." };
}
