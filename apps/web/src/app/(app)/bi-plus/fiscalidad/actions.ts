"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { createTaxRule, retireTaxRule, verifyTaxRule, type ActionInput } from "@/lib/bi-plus";
import { TAXES, TERRITORIES } from "@/lib/bi-plus-labels";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireCapability } from "@/lib/session";

export type FiscalActionState = { ok: boolean; message: string } | null;

const explain = (error: unknown) => (error instanceof EngineError ? error.message : `No se ha podido completar la operación (${failureCause(error)}).`);
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const optional = (form: FormData, key: string) => text(form, key) || null;
const isDate = (value: string | null) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Alta de una regla en borrador. Solo Sentidiño: las reglas fiscales las revisa un profesional antes de activarse. */
export async function createRuleAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.verificar_regla");
  const jurisdiction = text(form, "jurisdiccion");
  const tax = text(form, "impuesto");
  const dates = [optional(form, "fecha_publicacion"), optional(form, "vigente_desde"), optional(form, "vigente_hasta")];
  if (!(TERRITORIES as readonly string[]).includes(jurisdiction) || !(TAXES as readonly string[]).includes(tax)) return { ok: false, message: "La jurisdicción o el impuesto no son válidos." };
  if (!/^[a-z0-9][a-z0-9_.-]{1,39}$/.test(text(form, "regla"))) return { ok: false, message: "El identificador usa minúsculas, números, punto, guion y guion bajo (2 a 40 caracteres)." };
  if (!dates.every(isDate)) return { ok: false, message: "Alguna fecha no es válida." };
  const body: ActionInput = {
    regla: text(form, "regla"),
    jurisdiccion: jurisdiction,
    impuesto: tax,
    base_legal: optional(form, "base_legal"),
    url_oficial: optional(form, "url_oficial"),
    articulo: optional(form, "articulo"),
    fecha_publicacion: dates[0] ?? null,
    vigente_desde: dates[1] ?? null,
    vigente_hasta: dates[2] ?? null,
    condiciones_entidad: optional(form, "condiciones_entidad"),
    excepciones: optional(form, "excepciones"),
    transitorias: optional(form, "transitorias"),
    evidencia_requerida: optional(form, "evidencia_requerida"),
  };
  try {
    const rule = await createTaxRule(user.tenantId, body);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.regla.crear", entity: "tax_rule", entityId: String(rule.id), detail: { regla: rule.regla, version: rule.version }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad");
    return { ok: true, message: `Regla ${rule.regla} v${rule.version} creada en borrador.` };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

export async function verifyRuleAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.verificar_regla");
  const id = Number(form.get("id"));
  const reviewer = text(form, "revisor");
  if (!Number.isInteger(id) || id <= 0) return { ok: false, message: "La petición no es válida." };
  try {
    await verifyTaxRule(user.tenantId, user.id, id, reviewer);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.regla.verificar", entity: "tax_rule", entityId: String(id), detail: { revisor: reviewer }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad");
    return { ok: true, message: "Regla verificada." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

export async function retireRuleAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.verificar_regla");
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { ok: false, message: "La petición no es válida." };
  try {
    await retireTaxRule(user.tenantId, id);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.regla.retirar", entity: "tax_rule", entityId: String(id), ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad");
    return { ok: true, message: "Regla retirada." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}
