"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { addScenarioVersion, cloneScenario, createScenario, createScenarioBase } from "@/lib/bi-plus";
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

const ASSUMPTION_FIELDS = ["crecimiento_ventas_pct", "margen_bruto_pct", "personal_variacion_pct", "otros_gastos_variacion_pct", "dias_cobro", "dias_pago", "tipo_impuesto_pct"] as const;

/** Supuestos del formulario. Los vacíos se omiten: toman el valor histórico de la base. */
function parseAssumptions(form: FormData): { supuestos: Record<string, unknown> } | { error: string } {
  const supuestos: Record<string, unknown> = {};
  for (const field of ASSUMPTION_FIELDS) {
    const value = amount(form, field);
    if (value === undefined) return { error: `El valor de «${field}» no es un número válido.` };
    if (value !== null) supuestos[field] = value;
  }
  const horizonte = Number(form.get("horizonte") || 12);
  if (!Number.isInteger(horizonte) || horizonte < 1 || horizonte > 36) return { error: "El horizonte es de 1 a 36 meses." };
  supuestos.horizonte = horizonte;
  return { supuestos };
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
  const parsed = parseAssumptions(form);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  const supuestos = parsed.supuestos;
  try {
    const scenario = await createScenario(user.tenantId, user.id, { base_id: baseId, nombre, supuestos });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.escenarios.crear", entity: "scenario", entityId: String(scenario.id), detail: { base: baseId, hash: scenario.version.hash_inputs }, ip: await clientIp() });
    revalidatePath("/bi-plus/escenarios");
    return { ok: true, message: `Escenario «${scenario.nombre}» calculado. Ábrelo en la lista.` };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

/** Revisión nueva de un escenario con otros supuestos. La versión publicada no se modifica. */
export async function addVersionAction(_: ScenarioActionState, form: FormData): Promise<ScenarioActionState> {
  const user = await requireCapability("escenarios.crear");
  const id = Number(form.get("id"));
  const motivo = text(form, "motivo");
  if (!Number.isInteger(id) || id <= 0 || motivo.length < 3 || motivo.length > 500) return { ok: false, message: "Indica el motivo de la revisión (de 3 a 500 caracteres)." };
  const parsed = parseAssumptions(form);
  if ("error" in parsed) return { ok: false, message: parsed.error };
  try {
    const scenario = await addScenarioVersion(user.tenantId, user.id, id, { supuestos: parsed.supuestos, motivo });
    if (scenario.sin_cambios) return { ok: true, message: "Los supuestos son los mismos que los de la última versión: no se ha creado ninguna revisión." };
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.escenarios.version", entity: "scenario", entityId: String(id), detail: { version: scenario.version.numero, hash: scenario.version.hash_inputs }, ip: await clientIp() });
    revalidatePath(`/bi-plus/escenarios/${id}`);
    revalidatePath("/bi-plus/escenarios");
    return { ok: true, message: `Revisión ${scenario.version.numero} calculada. Las versiones anteriores no cambian.` };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

/** Copia un escenario (con los supuestos de una versión) sobre la misma base. */
export async function cloneScenarioAction(_: ScenarioActionState, form: FormData): Promise<ScenarioActionState> {
  const user = await requireCapability("escenarios.crear");
  const id = Number(form.get("id"));
  const version = Number(form.get("version"));
  const nombre = text(form, "nombre");
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(version) || version <= 0 || nombre.length < 3 || nombre.length > 120) return { ok: false, message: "Indica un nombre de entre 3 y 120 caracteres para la copia." };
  try {
    const copy = await cloneScenario(user.tenantId, user.id, id, { nombre, version });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.escenarios.clonar", entity: "scenario", entityId: String(copy.id), detail: { origen: id, version }, ip: await clientIp() });
    revalidatePath("/bi-plus/escenarios");
    return { ok: true, message: `Copia «${copy.nombre}» creada. La encuentras en la lista de escenarios.` };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}
