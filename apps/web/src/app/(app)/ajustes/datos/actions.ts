"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";
import {
  getSyncStatus,
  runSyncStep,
  saveSyncSettings,
  type SyncStatus,
} from "@/lib/sync";

export type SyncStepState = {
  done: boolean;
  busy: boolean;
  error: string | null;
  status: SyncStatus | null;
};

/**
 * Un tramo de sincronización. El navegador la llama en bucle hasta que `done` es true:
 * cada llamada dura menos que el límite de las funciones de Vercel.
 */
export async function syncStep(first: boolean): Promise<SyncStepState> {
  const user = await requireRole("cliente_admin");
  try {
    if (first) {
      await audit({
        tenantId: user.tenantId,
        userId: user.id,
        action: "sincronizacion.manual",
        entity: "sync",
        ip: await clientIp(),
      });
    }
    const result = await runSyncStep(user.tenantId, { trigger: "manual" });
    if (result.done) revalidatePath("/ajustes/datos");
    return {
      done: result.done,
      busy: result.busy,
      error: result.ok
        ? null
        : (result.error?.message ?? "La sincronización ha fallado."),
      status: result.status,
    };
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    // Un corte entre la interfaz y el motor no pierde nada: el trabajo hecho está guardado.
    let status: SyncStatus | null = null;
    try {
      status = await getSyncStatus(user.tenantId);
    } catch {
      status = null;
    }
    return {
      done: !(status?.running ?? false),
      busy: false,
      error: error.message,
      status,
    };
  }
}

export async function setSyncInterval(formData: FormData): Promise<void> {
  const user = await requireRole("cliente_admin");
  const hours = Number(formData.get("interval_hours"));
  if (![1, 6, 12, 24].includes(hours)) return;
  await saveSyncSettings(user.tenantId, hours);
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "sincronizacion.frecuencia",
    entity: "sync",
    detail: { horas: hours },
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/datos");
}
