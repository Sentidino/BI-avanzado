"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { assignFinding, changeFindingState, recommendationToAction, runAudit } from "@/lib/bi-plus";
import { FINDING_STATUS_LABELS, type FindingStatus } from "@/lib/bi-plus-labels";
import { failureCause, EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

export type BiPlusActionState = { ok: boolean; message: string } | null;

const explain = (error: unknown) => (error instanceof EngineError ? error.message : `No se ha podido completar la operación (${failureCause(error)}).`);

/** Ejecuta los controles implementados sobre la última sincronización. Solo administradores del cliente. */
export async function runAuditAction(): Promise<BiPlusActionState> {
  const user = await requireRole("cliente_admin");
  try {
    const run = await runAudit(user.tenantId, user.id);
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "bi_plus.ejecutar",
      entity: "audit_run",
      entityId: String(run.id),
      detail: {
        reutilizada: run.reutilizada ?? false,
        ejecutados: run.cobertura.ejecutados,
        incidencias: run.cobertura.incidencias,
      },
      ip: await clientIp(),
    });
    revalidatePath("/bi-plus", "layout");
    return {
      ok: true,
      message: run.reutilizada
        ? "No hay datos ni ajustes nuevos desde la última revisión de hoy: se muestra esa misma ejecución."
        : `Revisión completada: ${run.cobertura.ejecutados} controles ejecutados, ${run.cobertura.incidencias} con incidencia.`,
    };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

const STATES = Object.keys(FINDING_STATUS_LABELS) as FindingStatus[];

/** Cambia el estado de un hallazgo. Quien lo cambia y por qué queda en su cronología. */
export async function changeFindingStateAction(_: BiPlusActionState, form: FormData): Promise<BiPlusActionState> {
  const user = await requireRole("cliente_admin");
  const id = Number(form.get("id"));
  const revision = Number(form.get("revision"));
  const estado = String(form.get("estado") ?? "");
  const motivo = String(form.get("motivo") ?? "").trim();
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(revision) || revision < 0 || !STATES.includes(estado as FindingStatus)) {
    return { ok: false, message: "La petición no es válida." };
  }
  try {
    await changeFindingState(user.tenantId, user.id, id, {
      estado,
      revision,
      motivo: motivo || null,
    });
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "bi_plus.hallazgo",
      entity: "audit_finding",
      entityId: String(id),
      detail: { estado },
      ip: await clientIp(),
    });
    revalidatePath(`/bi-plus/hallazgos/${id}`);
    revalidatePath("/bi-plus/hallazgos");
    return {
      ok: true,
      message: `Hallazgo pasado a «${FINDING_STATUS_LABELS[estado as FindingStatus]}».`,
    };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Asigna responsable y vencimiento. Un campo vacío quita la asignación. */
export async function assignFindingAction(_: BiPlusActionState, form: FormData): Promise<BiPlusActionState> {
  const user = await requireRole("cliente_admin");
  const id = Number(form.get("id"));
  const revision = Number(form.get("revision"));
  const owner = String(form.get("responsable") ?? "");
  const due = String(form.get("vence") ?? "");
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(revision) || revision < 0) return { ok: false, message: "La petición no es válida." };
  if (owner && !UUID.test(owner)) return { ok: false, message: "El responsable no es válido." };
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { ok: false, message: "La fecha de vencimiento no es válida." };
  try {
    await assignFinding(user.tenantId, user.id, id, { revision, responsable_id: owner || null, vence: due || null });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.asignacion", entity: "audit_finding", entityId: String(id), detail: { responsable: owner || null, vence: due || null }, ip: await clientIp() });
    revalidatePath(`/bi-plus/hallazgos/${id}`);
    revalidatePath("/bi-plus/hallazgos");
    return { ok: true, message: owner || due ? "Asignación guardada." : "Asignación quitada." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}

/** Lleva una recomendación vigente al plan de mejora. Los textos y la evidencia los pone el motor. */
export async function recommendationToActionAction(_: BiPlusActionState, form: FormData): Promise<BiPlusActionState> {
  const user = await requireRole("cliente_admin");
  const id = String(form.get("id") ?? "");
  const empresa = Number.parseInt(String(form.get("empresa") ?? ""), 10);
  if (!/^REC-[A-Z]{3}-\d{2}$/.test(id) || !Number.isInteger(empresa) || empresa < 0) return { ok: false, message: "Recomendación no válida." };
  try {
    const action = await recommendationToAction(user.tenantId, id, empresa);
    await audit({ tenantId: user.tenantId, userId: user.id, action: "bi_plus.plan.crear", entity: "improvement_action", entityId: String(action.id), detail: { recomendacion: id, empresa }, ip: await clientIp() });
    revalidatePath("/bi-plus", "layout");
    return { ok: true, message: "Añadida al plan de mejora como propuesta." };
  } catch (error) {
    return { ok: false, message: explain(error) };
  }
}
