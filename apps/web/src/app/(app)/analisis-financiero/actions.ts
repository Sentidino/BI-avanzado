"use server";

import { revalidatePath } from "next/cache";

import { logQuestion } from "@/lib/assistant/usage";
import { audit } from "@/lib/audit";
import { addAnalysisPin, analysisCompany, createAssumptionSet, getAnalysisRun, listStatements, refreshAnalysisPin, removeAnalysisPin, runAnalysis, storeExplanation, storeStatement, type Statement } from "@/lib/af2";
import { buildMoves, type MoveDraft } from "@/lib/af2-simulador";
import { answerQuestion, type QuestionAnswer } from "@/lib/af2-pregunta";
import { explainPackage, explanationFailure, type ExplainOutcome } from "@/lib/af2-narrative";
import type { Af2Package } from "@/lib/af2-package";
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

export type QuestionResult = { ok: true; answer: QuestionAnswer } | { ok: false; message: string };

const QUESTION_MAX = 500;
const WEEK_MAX = 40;

/**
 * Una pregunta libre sobre el análisis abierto. Se responde con los datos de esa ejecución (y de esa
 * empresa, que es la del análisis, no la del selector): el texto lo redacta Claude con marcadores y el
 * servidor pone las cifras. Las declaraciones de la persona se le pasan como datos, sin valor de cifra.
 */
export async function askAnalysis(runId: string, question: string, week: string | null): Promise<QuestionResult> {
  const user = await getCurrentUser();
  const text = question.trim();
  if (!UUID.test(runId)) return { ok: false, message: "Análisis no válido." };
  if (text.length === 0 || text.length > QUESTION_MAX) return { ok: false, message: `La pregunta tiene que tener entre 1 y ${QUESTION_MAX} caracteres.` };
  if (week !== null && (week.length > WEEK_MAX || week.length === 0)) return { ok: false, message: "Semana no válida." };
  const started = Date.now();
  try {
    const pkg = await getAnalysisRun(user.tenantId, runId);
    if (!isAnalysis(pkg.plantilla)) return { ok: false, message: "Este análisis no admite preguntas." };
    const statements: Statement[] = await listStatements(user.tenantId, runId);
    const outcome = await answerQuestion(pkg, {
      question: text,
      week,
      statements: statements.map((item) => ({ texto: item.texto, magnitud: item.magnitud, unidad: item.unidad, fecha_referida: item.fecha_referida, alcance: item.alcance })),
    });
    if (outcome.model && outcome.usage) {
      await logQuestion({
        tenantId: user.tenantId,
        userId: user.id,
        question: `[Análisis financiero II] ${text}`,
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
      action: "analisis.preguntado",
      entity: "af2_runs",
      entityId: runId,
      detail: { plantilla: pkg.plantilla, fuente: outcome.answer.fuente, estado: outcome.answer.estado, aclaracion: outcome.answer.aclaracion !== null },
      ip: await clientIp(),
    });
    return { ok: true, answer: outcome.answer };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}

/**
 * Registra lo que la persona dice (una cantidad, una fecha o una opción) como declaración de esta
 * conversación. No cambia ninguna cifra del análisis: es material para una simulación en copia.
 */
export async function recordStatement(
  runId: string,
  input: { texto: string; magnitud: string | null; unidad: "moneda" | "dias" | "fecha" | null; fecha_referida: string | null },
): Promise<{ ok: true; statement: Statement } | { ok: false; message: string }> {
  const user = await getCurrentUser();
  if (!UUID.test(runId)) return { ok: false, message: "Análisis no válido." };
  const texto = input.texto.trim();
  if (texto.length === 0 || texto.length > 300) return { ok: false, message: "La declaración tiene que tener entre 1 y 300 caracteres." };
  if (input.magnitud !== null && !/^\d{1,14}(\.\d{1,2})?$/.test(input.magnitud)) return { ok: false, message: "La cantidad no es un importe válido." };
  const fecha = input.fecha_referida !== null && /^\d{4}-\d{2}-\d{2}$/.test(input.fecha_referida) ? input.fecha_referida : null;
  if (input.fecha_referida !== null && fecha === null) return { ok: false, message: "La fecha no es válida." };
  try {
    const statement = await storeStatement(user.tenantId, user.id, runId, {
      texto,
      magnitud: input.magnitud,
      unidad: input.unidad,
      fecha_referida: fecha,
      alcance: "conversacion",
    });
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "analisis.declaracion",
      entity: "af2_statements",
      entityId: statement.id,
      detail: { unidad: statement.unidad, con_cantidad: statement.magnitud !== null, alcance: statement.alcance },
      ip: await clientIp(),
    });
    return { ok: true, statement };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}

export type SimulationResult = { ok: true; sim: Af2Package; textos: string[] } | { ok: false; message: string };

/**
 * Calcula el efecto de mover cobros: guarda los movimientos como supuestos de una copia y pide el
 * escenario con ellos, del mismo corte que el análisis abierto. Nada de esto cambia Odoo.
 */
export async function simulateAnalysis(runId: string, drafts: MoveDraft[]): Promise<SimulationResult> {
  const user = await getCurrentUser();
  if (!UUID.test(runId)) return { ok: false, message: "Análisis no válido." };
  try {
    const base = await getAnalysisRun(user.tenantId, runId);
    if (base.plantilla !== "weekly_liquidity") return { ok: false, message: "Este análisis no admite simulaciones." };
    const built = buildMoves(drafts, base);
    if (!built.ok) return { ok: false, message: built.errors.join(" ") };
    const setId = await createAssumptionSet(
      user.tenantId,
      user.id,
      base.perimetro.empresa_id,
      `Simulación sobre ${runId.slice(0, 8)}`,
      built.moves,
    );
    const sim = await runAnalysis(user.tenantId, user.id, base.perimetro.empresa_id, "weekly_liquidity", { supuestos: setId });
    if (sim.corte !== base.corte) {
      return { ok: false, message: "Los datos han cambiado desde que se abrió el análisis. Vuelve a abrirlo y simula de nuevo." };
    }
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "analisis.simulado",
      entity: "af2_runs",
      entityId: runId,
      detail: { movimientos: built.moves.length, supuestos: setId, empresa: base.perimetro.empresa_id },
      ip: await clientIp(),
    });
    return { ok: true, sim, textos: built.textos };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
}
