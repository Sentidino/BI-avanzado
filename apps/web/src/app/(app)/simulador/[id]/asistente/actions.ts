"use server";

import { z } from "zod";

import { audit } from "@/lib/audit";
import { EngineError, failureCause } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { getCurrentUser, requireCapability } from "@/lib/session";
import { fillSimContentFromOdoo, previewSimPlan, saveSimContent, simSpread, simTableImport, simTableView } from "@/lib/simulador";
import { MAX_CELL, MAX_COLUMNS, MAX_ROWS, type TableImport, type TableView } from "@/lib/simulador-table";
import type { PlanContentResponse, Preview } from "@/lib/simulador-wizard";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

const explain = (error: unknown) => (error instanceof EngineError ? error.message : `No se ha podido completar la operación (${failureCause(error)}).`);

const planId = z.number().int().positive();
// El motor valida el plan entero (tipos, rangos, importes en texto); aquí solo se acota el tamaño.
const planBody = z.record(z.string(), z.unknown()).refine((plan) => JSON.stringify(plan).length < 200_000, "El plan es demasiado grande.");

const saveInput = z.object({
  id: planId,
  revision: z.number().int().min(0),
  plan: planBody,
  origenes: z.record(z.string().max(120), z.string().max(20)).refine((map) => Object.keys(map).length <= 500, "Demasiados valores con origen."),
  pasos: z.array(z.number().int().min(1).max(7)).max(7),
});

/** Guarda el borrador del plan (todo el contenido). Solo el dueño, con la revisión que vio. */
export async function saveContentAction(raw: unknown): Promise<Result<PlanContentResponse>> {
  const user = await requireCapability("simulador.editar");
  const parsed = saveInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Hay algo en el plan que no se puede guardar. Revisa los campos marcados." };
  try {
    const { id, ...content } = parsed.data;
    return { ok: true, data: await saveSimContent(user.tenantId, user.id, id, content) };
  } catch (error) {
    return { ok: false, error: explain(error) };
  }
}

const fillInput = z.object({ id: planId, revision: z.number().int().min(0), reemplazar: z.boolean() });

/** Rellena el plan con los últimos 12 meses reales. No pisa lo tecleado salvo que se confirme. */
export async function fillFromOdooAction(raw: unknown): Promise<Result<PlanContentResponse>> {
  const user = await requireCapability("simulador.editar");
  const parsed = fillInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Ese plan no existe." };
  try {
    const data = await fillSimContentFromOdoo(user.tenantId, user.id, parsed.data.id, parsed.data.revision, parsed.data.reemplazar);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "simulador.plan.contenido_desde_odoo", entity: "sim_plan", entityId: String(parsed.data.id), detail: { reemplazar: parsed.data.reemplazar }, ip: await clientIp() });
    return { ok: true, data };
  } catch (error) {
    return { ok: false, error: explain(error) };
  }
}

const previewInput = z.object({ plan: planBody, referencia: planBody.nullable() });

/** Simula el plan que se está rellenando (sin guardarlo) y pide sus avisos. La cuenta la hace el motor. */
export async function previewPlanAction(raw: unknown): Promise<Result<Preview>> {
  const user = await getCurrentUser();
  const parsed = previewInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Hay algo en el plan que no se puede calcular todavía." };
  try {
    return { ok: true, data: await previewSimPlan(user.tenantId, parsed.data.plan, parsed.data.referencia) };
  } catch (error) {
    return { ok: false, error: explain(error) };
  }
}

// ----------------------------------------------------------------------------- tabla mes a mes

const tableInput = z.object({ plan: planBody });

/** Las ventas y los gastos del plan que se está rellenando, mes a mes. */
export async function tableViewAction(raw: unknown): Promise<Result<TableView>> {
  const user = await getCurrentUser();
  const parsed = tableInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Hay algo en el plan que no se puede mostrar como tabla todavía." };
  try {
    return { ok: true, data: await simTableView(user.tenantId, parsed.data.plan) };
  } catch (error) {
    return { ok: false, error: explain(error) };
  }
}

// Solo el texto de las celdas, acotado: el archivo lo ha leído el navegador y el motor nunca lo ve.
const cell = z.string().max(MAX_CELL).nullable();
const importInput = z.object({ plan: planBody, filas: z.array(z.array(cell).max(MAX_COLUMNS)).max(MAX_ROWS) });

/** Valida una tabla subida o pegada. No guarda nada: el plan nuevo se guarda como cualquier cambio. */
export async function importTableAction(raw: unknown): Promise<Result<TableImport>> {
  const user = await getCurrentUser();
  const parsed = importInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "La tabla es demasiado grande o tiene celdas con demasiado texto." };
  try {
    return { ok: true, data: await simTableImport(user.tenantId, parsed.data.plan, parsed.data.filas) };
  } catch (error) {
    return { ok: false, error: explain(error) };
  }
}

const spreadInput = z.object({
  total: z.string().regex(/^-?\d{1,13}(\.\d{1,2})?$/, "Escribe un total con como mucho dos decimales."),
  meses: z.number().int().min(1).max(36),
  pesos: z.array(z.string().regex(/^\d{1,13}(\.\d{1,4})?$/)).max(36).nullable(),
});

/** Reparte un total anual entre los meses sin perder ni un céntimo (lo calcula el motor). */
export async function spreadAction(raw: unknown): Promise<Result<string[]>> {
  const user = await getCurrentUser();
  const parsed = spreadInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "No se puede repartir ese total." };
  try {
    return { ok: true, data: await simSpread(user.tenantId, parsed.data.total, parsed.data.meses, parsed.data.pesos) };
  } catch (error) {
    return { ok: false, error: explain(error) };
  }
}
