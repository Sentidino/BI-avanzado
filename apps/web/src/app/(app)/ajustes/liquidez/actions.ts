"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { addLiquidityItem, liquidityCompany, retireLiquidityItem } from "@/lib/liquidity";
import { parseLiquidityForm } from "@/lib/liquidity-forms";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type LiquidityState = { ok: boolean; message: string } | null;

const NO_COMPANY = "Elige una empresa en la cabecera: una reserva o una línea de crédito es siempre de una empresa.";

/** Solo la administración del cliente registra la reserva, las líneas y la caja restringida. */
export async function addItem(_previous: LiquidityState, form: FormData): Promise<LiquidityState> {
  const user = await requireRole("cliente_admin");
  const parsed = parseLiquidityForm(form);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  try {
    const company = await liquidityCompany(user.tenantId);
    if (!company.ok) return { ok: false, message: NO_COMPANY };
    // La pantalla se pintó para una empresa: si entretanto se cambió en la cabecera, no se guarda en otra.
    if (String(form.get("empresa") ?? "") !== String(company.id)) return { ok: false, message: "Has cambiado de empresa en la cabecera. Revisa los datos y vuelve a guardar." };
    const id = await addLiquidityItem(user.tenantId, user.id, company.id, parsed.value);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "liquidez.alta", entity: "af2_liquidity_items", entityId: String(id), detail: { empresa: company.id, ...parsed.value }, ip: await clientIp() });
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  revalidatePath("/ajustes/liquidez");
  return { ok: true, message: "Guardado. Los análisis de tesorería ya lo tienen en cuenta." };
}

/** Retirar no borra: el dato deja de contar y queda en el historial. */
export async function retireItem(_previous: LiquidityState, form: FormData): Promise<LiquidityState> {
  const user = await requireRole("cliente_admin");
  const id = Number(form.get("id"));
  if (!Number.isSafeInteger(id) || id <= 0) return { ok: false, message: "Dato no válido." };
  try {
    const retired = await retireLiquidityItem(user.tenantId, user.id, id);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "liquidez.retirada", entity: "af2_liquidity_items", entityId: String(id), detail: { empresa: retired.empresa_id, tipo: retired.tipo, nombre: retired.nombre }, ip: await clientIp() });
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  revalidatePath("/ajustes/liquidez");
  return { ok: true, message: "Retirado. Ya no cuenta, pero sigue en el historial." };
}
