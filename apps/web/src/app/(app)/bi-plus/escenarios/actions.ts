"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { createScenario, createScenarioBase } from "@/lib/bi-plus";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireCapability } from "@/lib/session";

export type ScenarioActionState = { ok: boolean; message: string } | null;

const explain = (error: unknown) => (error instanceof EngineError ? error.message : `No se ha podido completar la operación (${failureCause(error)}).`);
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const NUMBER = /^-?\d{1,6}([.,]\d{1,4})?$/;

/** Número del formulario (admite coma decimal) o null si está vacío; `undefined` si no es válido. */
function amount(form: FormData, key: string): string | null | undefined {
  const value = text(form, key);
  if (value === "") return null;
  return NUMBER.test(value) ? value.replace(",", ".") : undefined;
}

/** Congela la base real de una empresa a una fecha de corte. La base no se puede modificar después. */
export async function createBaseAction(_: ScenarioActionState, form: FormData): Promise<ScenarioActionState> {
  const user = await requireCapability("escenarios.crear");
  const empresa = Number(form.get("empresa"));
  const nombre = text(form, "nombre");
  const corte = text(form, "corte");
  if (!Number.isInteger(empresa) || empresa < 0 || nombre.length < 3 || nombre.length > 120) return { ok: false, message: "Indica la empresa y un nombre de entre 3 y 120 caracteres." };
  if (corte !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(corte)) return { ok: false, message: "La fecha de corte no es válida." };
  try {
    await createScenarioBase(user.tenantId, user.id, { empresa, nombre, corte: corte || null });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.escenarios.base", entity: "scenario_base", entityId: String(empresa), detail: { nombre, corte: corte || "último mes cerrado" }, ip: await clientIp() });
    revalidatePath("/bi-plus/escenarios");
    return { ok: true, message: "Base congelada. Ya puedes crear escenarios sobre ella." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

/** Crea un escenario sobre una base, con su versión 1 calculada por el motor. Es una simulación. */
export async function createScenarioAction(_: ScenarioActionState, form: FormData): Promise<ScenarioActionState> {
  const user = await requireCapability("escenarios.crear");
  const baseId = Number(form.get("base_id"));
  const nombre = text(form, "nombre");
  if (!Number.isInteger(baseId) || baseId <= 0 || nombre.length < 3 || nombre.length > 120) return { ok: false, message: "Elige una base y un nombre de entre 3 y 120 caracteres." };
  const fields = ["crecimiento_ventas_pct", "margen_bruto_pct", "personal_variacion_pct", "otros_gastos_variacion_pct", "dias_cobro", "dias_pago", "tipo_impuesto_pct"] as const;
  const supuestos: Record<string, unknown> = {};
  for (const field of fields) {
    const value = amount(form, field);
    if (value === undefined) return { ok: false, message: `El valor de «${field}» no es un número válido.` };
    if (value !== null) supuestos[field] = value;
  }
  const horizonte = Number(form.get("horizonte") || 12);
  if (!Number.isInteger(horizonte) || horizonte < 1 || horizonte > 36) return { ok: false, message: "El horizonte es de 1 a 36 meses." };
  supuestos.horizonte = horizonte;
  try {
    const scenario = await createScenario(user.tenantId, user.id, { base_id: baseId, nombre, supuestos });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.escenarios.crear", entity: "scenario", entityId: String(scenario.id), detail: { base: baseId, hash: scenario.version.hash_inputs }, ip: await clientIp() });
    revalidatePath("/bi-plus/escenarios");
    return { ok: true, message: `Escenario «${scenario.nombre}» calculado. Ábrelo en la lista.` };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}
