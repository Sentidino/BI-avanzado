"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { resetAccountLine, setAccountLine } from "@/lib/metrics";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type MappingResult = { ok: boolean; error: string | null };

/** Asigna una cuenta a una línea de informe. `"__defecto__"` vuelve a la asignación automática. */
export async function assignAccount(accountId: number, line: string): Promise<MappingResult> {
  const user = await requireRole("cliente_admin");
  if (!Number.isInteger(accountId) || accountId <= 0) {
    return { ok: false, error: "Cuenta no válida." };
  }
  try {
    if (line === "__defecto__") await resetAccountLine(user.tenantId, accountId);
    else await setAccountLine(user.tenantId, accountId, line === "" ? null : line);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return { ok: false, error: "No se pudo guardar el cambio. Vuelve a intentarlo." };
  }
  // Cambiar el mapeo cambia las cifras de los informes: queda registrado quién lo hizo.
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "plan_cuentas.asignar",
    entity: "account",
    entityId: String(accountId),
    detail: { linea: line === "__defecto__" ? "(por defecto)" : line || "(sin asignar)" },
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/plan-de-cuentas");
  return { ok: true, error: null };
}
