"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { changeFindingState, runAudit } from "@/lib/bi-plus";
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
        ? "No hay datos nuevos desde la última revisión de hoy: se muestra esa misma ejecución."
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
