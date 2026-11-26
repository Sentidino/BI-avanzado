"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { cancelAdjustment, cancelDebtEvent, createDebtEvent, cancelDeclaration, createAdjustment, cancelParameterOverride, createDeclaration, saveBoxMap, createParameterOverride, createTaxRule, retireTaxRule, verifyTaxRule, type ActionInput } from "@/lib/bi-plus";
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

const UNITS = ["porcentaje", "moneda", "dias", "unidades"];

/** Ajuste manual de un parámetro fiscal para este cliente. Exige motivo: quien lo ajusta responde de él. */
export async function createOverrideAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.ajustar_parametro");
  const parameter = text(form, "parametro");
  if (!/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/.test(parameter)) return { ok: false, message: "El identificador del parámetro no es válido." };
  // Formato español en el formulario; al motor viaja como decimal exacto en texto.
  const value = text(form, "valor").replace(/\./g, "").replace(",", ".");
  if (!/^-?\d{1,15}(\.\d{1,6})?$/.test(value)) return { ok: false, message: "El valor no es un número válido (hasta 6 decimales)." };
  const since = text(form, "vigente_desde");
  const until = optional(form, "vigente_hasta");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !isDate(until)) return { ok: false, message: "Indica desde qué fecha se aplica." };
  const reason = text(form, "motivo");
  if (reason.length < 10) return { ok: false, message: "Explica el motivo del ajuste (al menos 10 caracteres)." };
  const company = text(form, "empresa");
  const unit = optional(form, "unidad");
  if (unit !== null && !UNITS.includes(unit)) return { ok: false, message: "La unidad no es válida." };
  const body: ActionInput = { parametro: parameter, empresa: company === "" ? null : Number(company), valor: value, vigente_desde: since, vigente_hasta: until, motivo: reason, nombre: optional(form, "nombre"), unidad: unit };
  try {
    await createParameterOverride(user.tenantId, user.id, body);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.parametro.ajustar", entity: "tax_parameter", entityId: parameter, detail: body, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Ajuste guardado. Se aplica desde la próxima revisión." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

export async function cancelOverrideAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.ajustar_parametro");
  const id = Number(form.get("id"));
  if (!Number.isInteger(id) || id <= 0) return { ok: false, message: "La petición no es válida." };
  try {
    await cancelParameterOverride(user.tenantId, user.id, id);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.parametro.anular", entity: "tax_parameter_override", entityId: String(id), ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Ajuste anulado." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

const DECLARATION_MODELS = ["111", "115", "190", "200", "202", "303", "347", "349", "390"];
const PERIOD = /^(0[1-9]|1[0-2]|[1-4]T|0A|[1-3]P)$/;

/** Carga manual de una declaración presentada. Las casillas llegan como «casilla» e «importe» repetidos. */
export async function createDeclarationAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.cargar_declaracion");
  const company = Number.parseInt(text(form, "empresa"), 10);
  const year = Number.parseInt(text(form, "ejercicio"), 10);
  const model = text(form, "modelo");
  const period = text(form, "periodo");
  const kind = text(form, "tipo");
  const presented = text(form, "fecha_presentacion");
  if (!Number.isInteger(company) || company < 0 || !Number.isInteger(year) || year < 2000 || year > 2100) return { ok: false, message: "La empresa o el ejercicio no son válidos." };
  if (!DECLARATION_MODELS.includes(model) || !PERIOD.test(period)) return { ok: false, message: "El modelo o el periodo no son válidos." };
  if (!["original", "sustitutiva", "complementaria"].includes(kind)) return { ok: false, message: "El tipo de declaración no es válido." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(presented)) return { ok: false, message: "Indica la fecha de presentación." };
  const names = form.getAll("casilla").map((value) => String(value).trim());
  const amounts = form.getAll("importe").map((value) => String(value).trim());
  const boxes: { casilla: string; importe: string }[] = [];
  for (const [index, name] of names.entries()) {
    const raw = amounts[index] ?? "";
    if (!name && !raw) continue; // fila vacía
    // Formato español en el formulario; al motor viaja como decimal exacto en texto.
    const amount = raw.replace(/\./g, "").replace(",", ".");
    if (!/^[0-9A-Za-z.\-]{1,12}$/.test(name)) return { ok: false, message: `La casilla «${name}» no es válida.` };
    if (!/^-?\d{1,15}(\.\d{1,2})?$/.test(amount)) return { ok: false, message: `El importe de la casilla ${name} no es válido (hasta dos decimales).` };
    boxes.push({ casilla: name, importe: amount });
  }
  if (boxes.length === 0) return { ok: false, message: "Indica al menos una casilla con su importe." };
  const incremental = kind === "complementaria" && form.get("alcance") === "incremental";
  const body = { empresa: company, modelo: model, ejercicio: year, periodo: period, tipo: kind, alcance: incremental ? "incremental" : "completa", fecha_presentacion: presented, justificante: optional(form, "justificante"), version_formulario: optional(form, "version_formulario"), notas: optional(form, "notas"), casillas: boxes };
  try {
    await createDeclaration(user.tenantId, user.id, body);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.declaracion.cargar", entity: "tax_declaration", entityId: `${model}-${year}-${period}`, detail: { empresa: company, modelo: model, ejercicio: year, periodo: period, tipo: kind, alcance: body.alcance, casillas: boxes.length }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Declaración guardada." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

export async function cancelDeclarationAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.cargar_declaracion");
  const id = Number(form.get("id"));
  const reason = text(form, "motivo");
  if (!Number.isInteger(id) || id <= 0) return { ok: false, message: "La petición no es válida." };
  if (reason.length < 10) return { ok: false, message: "Explica el motivo de la anulación (al menos 10 caracteres)." };
  try {
    await cancelDeclaration(user.tenantId, user.id, id, reason);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.declaracion.anular", entity: "tax_declaration", entityId: String(id), detail: { motivo: reason }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Declaración anulada." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

const BOX_MAPS: Record<string, boolean> = {
  "303:cuota_devengada": false,
  "111:retenciones": true,
  "115:retenciones": true,
  "200:resultado_contable": false,
  "200:base_imponible": false,
  "200:a_ingresar": false,
  "303:a_ingresar": false,
  "111:a_ingresar": false,
  "115:a_ingresar": false,
};

/** Qué casillas de un modelo (y, en retenciones, qué cuentas del libro) se concilian: las indica el cliente. */
export async function saveBoxMapAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.configurar");
  const model = text(form, "modelo");
  const concept = text(form, "concepto");
  const needsAccounts = BOX_MAPS[`${model}:${concept}`];
  if (needsAccounts === undefined) return { ok: false, message: "Ese modelo y concepto no se concilian todavía." };
  const since = text(form, "vigente_desde");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) return { ok: false, message: "Indica desde qué fecha vale esta correspondencia." };
  const list = (key: string) =>
    text(form, key)
      .split(/[\s,;]+/)
      .filter(Boolean);
  const boxes = list("casillas");
  if (boxes.length === 0 || boxes.length > 40 || new Set(boxes).size !== boxes.length) return { ok: false, message: "Indica entre una y 40 casillas, sin repetir." };
  if (!boxes.every((box) => /^[0-9A-Za-z.\-]{1,12}$/.test(box))) return { ok: false, message: "Alguna casilla no es válida: usa letras, números, punto o guion." };
  let accounts: string[] | null = null;
  if (needsAccounts) {
    accounts = list("cuentas");
    if (accounts.length === 0 || accounts.length > 20 || new Set(accounts).size !== accounts.length) return { ok: false, message: "Indica entre una y 20 cuentas del libro, sin repetir." };
    if (!accounts.every((account) => /^\d{1,10}$/.test(account))) return { ok: false, message: "Cada cuenta es un prefijo numérico del plan de cuentas (por ejemplo, 4751)." };
  }
  try {
    await saveBoxMap(user.tenantId, user.id, { modelo: model, concepto: concept, casillas: boxes, cuentas: accounts, vigente_desde: since });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.casillas", entity: "tax_box_map", entityId: `${model}-${concept}`, detail: { casillas: boxes, cuentas: accounts, vigente_desde: since }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Correspondencia guardada. Se aplica desde la próxima revisión." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

/** Ajuste de la base o pago a cuenta del impuesto sobre sociedades. Sin soporte no hay ajuste. */
export async function createAdjustmentAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.registrar_ajuste");
  const company = Number.parseInt(text(form, "empresa"), 10);
  const year = Number.parseInt(text(form, "ejercicio"), 10);
  const kind = text(form, "tipo");
  const concept = text(form, "concepto");
  const support = text(form, "soporte");
  if (!Number.isInteger(company) || company < 0 || !Number.isInteger(year) || year < 2000 || year > 2100) return { ok: false, message: "La empresa o el ejercicio no son válidos." };
  if (!["ajuste_base", "pago_a_cuenta"].includes(kind)) return { ok: false, message: "El tipo de ajuste no es válido." };
  if (concept.length < 3) return { ok: false, message: "Indica el concepto del ajuste." };
  if (support.length < 10) return { ok: false, message: "Indica el soporte del ajuste (al menos 10 caracteres): sin soporte no hay ajuste." };
  // Formato español en el formulario; al motor viaja como decimal exacto en texto.
  const amount = text(form, "importe").replace(/\./g, "").replace(",", ".");
  if (!/^-?\d{1,15}(\.\d{1,2})?$/.test(amount) || Number(amount) === 0) return { ok: false, message: "El importe no es válido (hasta dos decimales y distinto de cero)." };
  const body = { empresa: company, ejercicio: year, tipo: kind, concepto: concept, importe: amount, soporte: support };
  try {
    await createAdjustment(user.tenantId, user.id, body);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.sociedades.ajuste", entity: "tax_adjustment", entityId: `${company}-${year}`, detail: { tipo: kind, concepto: concept, importe: amount }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Registrado. Se aplica desde la próxima revisión." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

export async function cancelAdjustmentAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.registrar_ajuste");
  const id = Number(form.get("id"));
  const reason = text(form, "motivo");
  if (!Number.isInteger(id) || id <= 0) return { ok: false, message: "La petición no es válida." };
  if (reason.length < 10) return { ok: false, message: "Explica el motivo de la anulación (al menos 10 caracteres)." };
  try {
    await cancelAdjustment(user.tenantId, user.id, id, reason);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.sociedades.anular", entity: "tax_adjustment", entityId: String(id), detail: { motivo: reason }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Anulado." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

/** Pago, compensación, aplazamiento o ajuste de una deuda. Sin referencia ni evidencia no hay evento. */
export async function createDebtEventAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.registrar_pago");
  const company = Number.parseInt(text(form, "empresa"), 10);
  const year = Number.parseInt(text(form, "ejercicio"), 10);
  const target = text(form, "periodo_modelo").split("|");
  const kind = text(form, "tipo");
  const day = text(form, "fecha");
  const reference = text(form, "referencia");
  const evidence = text(form, "evidencia");
  if (!Number.isInteger(company) || company < 0 || !Number.isInteger(year) || year < 2000 || year > 2100) return { ok: false, message: "La empresa o el ejercicio no son válidos." };
  if (target.length !== 2 || !/^\d{3}$/.test(target[0] ?? "") || !/^(0[1-9]|1[0-2]|[1-4]T|0A|[1-3]P)$/.test(target[1] ?? "")) return { ok: false, message: "Elige la declaración a la que corresponde." };
  if (!["pago", "compensacion", "aplazamiento", "ajuste"].includes(kind)) return { ok: false, message: "El tipo de evento no es válido." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, message: "Indica la fecha del evento." };
  if (reference.length < 3) return { ok: false, message: "Indica la referencia (NRC, carta de pago, acuerdo…)." };
  if (evidence.length < 10) return { ok: false, message: "Indica la evidencia (al menos 10 caracteres): sin evidencia no hay evento." };
  // Formato español en el formulario; al motor viaja como decimal exacto en texto.
  const amount = text(form, "importe").replace(/\./g, "").replace(",", ".");
  if (!/^-?\d{1,15}(\.\d{1,2})?$/.test(amount) || Number(amount) === 0) return { ok: false, message: "El importe no es válido (hasta dos decimales y distinto de cero)." };
  const bank = text(form, "apunte_banco_id");
  if (bank && !/^\d{1,15}$/.test(bank)) return { ok: false, message: "El apunte del extracto no es válido." };
  const dueNew = optional(form, "vence_nuevo");
  if (!isDate(dueNew)) return { ok: false, message: "La nueva fecha de vencimiento no es válida." };
  const body = { empresa: company, modelo: target[0], ejercicio: year, periodo: target[1], tipo: kind, fecha: day, importe: amount, referencia: reference, evidencia: evidence, estado: text(form, "estado") === "pendiente" ? "pendiente" : "acreditado", vence_nuevo: dueNew, apunte_banco_id: bank ? Number(bank) : null };
  try {
    await createDebtEvent(user.tenantId, user.id, body);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.deuda.evento", entity: "tax_debt_event", entityId: `${target[0]}-${year}-${target[1]}`, detail: { tipo: kind, importe: amount, referencia: reference, estado: body.estado }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Registrado." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

export async function cancelDebtEventAction(_: FiscalActionState, form: FormData): Promise<FiscalActionState> {
  const user = await requireCapability("fiscal.registrar_pago");
  const id = Number(form.get("id"));
  const reason = text(form, "motivo");
  if (!Number.isInteger(id) || id <= 0) return { ok: false, message: "La petición no es válida." };
  if (reason.length < 10) return { ok: false, message: "Explica el motivo de la anulación (al menos 10 caracteres)." };
  try {
    await cancelDebtEvent(user.tenantId, user.id, id, reason);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.fiscal.deuda.anular", entity: "tax_debt_event", entityId: String(id), detail: { motivo: reason }, ip: await clientIp() });
    revalidatePath("/bi-plus/fiscalidad", "layout");
    return { ok: true, message: "Anulado." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}
