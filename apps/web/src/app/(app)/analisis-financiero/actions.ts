"use server";

import { revalidatePath } from "next/cache";

import { logQuestion } from "@/lib/assistant/usage";
import { audit } from "@/lib/audit";
import { addAnalysisPin, analysisCompany, getAnalysisRun, refreshAnalysisPin, removeAnalysisPin, storeExplanation } from "@/lib/af2";
import { explainPackage, explanationFailure, type ExplainOutcome } from "@/lib/af2-narrative";
import { ANALYSES, isAnalysis } from "@/lib/af2-package";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { getCurrentUser } from "@/lib/session";

export type AnalysisState = { ok: boolean; message: string } | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function refresh(template?: string) {
  revalidatePath("/mi-dashboard");
  if (template && isAnalysis(template)) revalidatePath(ANALYSES[template].href);
}

/**
 * Fija un análisis en «Mi dashboard». Se guarda la definición (plantilla, empresa y corte móvil),
 * no las cifras ni ningún texto: el panel se rehace con el cálculo del motor, sin IA. Una tarjeta
 * por análisis y empresa: pulsar dos veces devuelve la misma.
 */
export async function pinAnalysis(_previous: AnalysisState, form: FormData): Promise<AnalysisState> {
  const user = await getCurrentUser();
  const template = String(form.get("plantilla") ?? "");
  if (!isAnalysis(template)) return { ok: false, message: "Ese análisis no se puede fijar." };
  try {
    const company = await analysisCompany(user.tenantId);
    if (!company.ok) return { ok: false, message: "Elige una empresa en la cabecera: un análisis es siempre de una empresa." };
    // La pantalla se pintó para una empresa: si entretanto se cambió en la cabecera, no se fija otra.
    if (String(form.get("empresa") ?? "") !== String(company.id)) return { ok: false, message: "Has cambiado de empresa en la cabecera. Revisa el análisis y vuelve a fijarlo." };
    const spec = ANALYSES[template];
    await addAnalysisPin(user.tenantId, user.id, {
      clave: `${spec.informe.toLowerCase()}-empresa-${company.id}-base`,
      empresa: company.id,
      plantilla: template,
      titulo: (company.varias ? `${spec.titulo} · ${company.nombre}` : spec.titulo).slice(0, 140),
    });
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  refresh(template);
  return { ok: true, message: "Añadido a Mi dashboard." };
}

/** Vuelve a calcular una tarjeta con los datos de ahora. Si falla, conserva lo anterior y lo dice. */
export async function refreshPinnedAnalysis(_previous: AnalysisState, form: FormData): Promise<AnalysisState> {
  const user = await getCurrentUser();
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return { ok: false, message: "Tarjeta no válida." };
  try {
    const pin = await refreshAnalysisPin(user.tenantId, user.id, id);
    refresh(pin.plantilla);
    if (pin.error) return { ok: false, message: `No se ha podido actualizar: ${pin.error} Se conserva el último resultado válido.` };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  return { ok: true, message: "Actualizado." };
}

/** Quita la tarjeta del panel de quien la fijó. Volver a fijarla es un clic. */
export async function removePinnedAnalysis(_previous: AnalysisState, form: FormData): Promise<AnalysisState> {
  const user = await getCurrentUser();
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) return { ok: false, message: "Tarjeta no válida." };
  try {
    await removeAnalysisPin(user.tenantId, user.id, id);
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  revalidatePath("/mi-dashboard");
  revalidatePath("/analisis-financiero", "layout");
  return { ok: true, message: "Quitado de Mi dashboard." };
}

/**
 * Pide la explicación de una ejecución a Claude y la guarda si pasa las comprobaciones. Lo que
 * escribe Claude solo lleva cifras de marcadores: el motor pone los valores y revisa las referencias.
 */
export async function explainAnalysis(_previous: AnalysisState, form: FormData): Promise<AnalysisState> {
  const user = await getCurrentUser();
  const runId = String(form.get("ejecucion") ?? "");
  if (!UUID.test(runId)) return { ok: false, message: "Análisis no válido." };
  const started = Date.now();
  try {
    const pkg = await getAnalysisRun(user.tenantId, runId);
    if (!isAnalysis(pkg.plantilla)) return { ok: false, message: "Este análisis no tiene explicación." };
    let outcome: ExplainOutcome;
    try {
      outcome = await explainPackage(pkg);
    } catch (error) {
      // Claude no ha llegado a responder: no se guarda nada y el análisis sigue como estaba.
      return { ok: false, message: explanationFailure(error) };
    }
    await storeExplanation(user.tenantId, user.id, runId, outcome.explanation);
    if (outcome.model && outcome.usage) {
      await logQuestion({
        tenantId: user.tenantId,
        userId: user.id,
        question: `[Análisis financiero II] Explicación de «${pkg.informe} ${pkg.plantilla}» (ejecución ${runId.slice(0, 8)})`,
        model: outcome.model,
        usage: outcome.usage,
        costUsd: outcome.costUsd,
        toolCalls: outcome.intentos,
        outcome: outcome.outcome,
        durationMs: Date.now() - started,
      });
    }
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "analisis.explicado",
      entity: "af2_runs",
      entityId: runId,
      detail: { plantilla: pkg.plantilla, fuente: outcome.explanation.fuente, empresa: pkg.perimetro.empresa_id },
      ip: await clientIp(),
    });
    revalidatePath(ANALYSES.weekly_liquidity.href);
    return {
      ok: true,
      message: outcome.explanation.fuente === "ia" ? "Explicación verificada guardada." : "Explicación de plantilla guardada: sin IA verificada.",
    };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}
