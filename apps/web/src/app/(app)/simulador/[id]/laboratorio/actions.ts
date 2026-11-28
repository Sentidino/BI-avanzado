"use server";

import { z } from "zod";

import { EngineError, failureCause } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";
import { getCurrentUser } from "@/lib/session";
import { getSimLab } from "@/lib/simulador";
import { MAX_EVENTS, type Lab } from "@/lib/simulador-lab";

export type LabResult = { ok: true; data: Lab } | { ok: false; error: string };

const input = z.object({
  id: z.number().int().positive(),
  // El motor valida cada palanca y su rango; aquí solo se acota el tamaño de lo que se acepta.
  palancas: z.record(z.string(), z.unknown()),
  guardado: z.boolean().default(false),
});

/**
 * Recalcula el escenario con otras palancas. La cuenta la hace el motor, no el navegador, y nada se
 * guarda: es una simulación. Exige el módulo (solo por usuario) y que el plan sea visible para quien
 * lo pide.
 */
export async function runLabAction(raw: unknown): Promise<LabResult> {
  const parsed = input.safeParse(raw);
  const tooBig = parsed.success && (JSON.stringify(parsed.data.palancas).length > 20_000 || (Array.isArray(parsed.data.palancas.sucesos) && parsed.data.palancas.sucesos.length > MAX_EVENTS));
  if (!parsed.success || tooBig) return { ok: false, error: "Hay una palanca fuera de rango. Restablece el grupo que acabas de tocar." };
  try {
    // Sin el módulo (o con ámbito de cartera comercial) no hay laboratorio, y se dice sin romper la página.
    await requireModuleData("simulador");
    const user = await getCurrentUser();
    return { ok: true, data: await getSimLab(user.tenantId, user.id, parsed.data.id, parsed.data.palancas, parsed.data.guardado) };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, error: error.message };
    return { ok: false, error: `No se ha podido calcular el escenario (${failureCause(error)}).` };
  }
}
