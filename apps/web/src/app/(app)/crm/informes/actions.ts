"use server";

import Anthropic from "@anthropic-ai/sdk";

import { dailyLimit, logQuestion, questionsToday } from "@/lib/assistant/usage";
import { EMPTY_USAGE } from "@/lib/assistant/pricing";
import { audit } from "@/lib/audit";
import { analyzeReport, latestReportAi, reportCall, saveReportAi, type SavedReportAi } from "@/lib/crm-report-ai";
import { getCrmReport, isPeriodReport, paramsKey, reportAccess, type ReportId, type ReportParams } from "@/lib/crm-reports";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { getCurrentUser } from "@/lib/session";

/** Los parámetros llegan del navegador: se validan antes de pedir nada al motor. */
function cleanParams(informe: ReportId, params: ReportParams | null): ReportParams | undefined | "invalid" {
  if (informe === "direccion" || informe === "fiabilidad" || informe === "salud" || informe === "seguimiento" || informe === "prioridad" || informe === "velocidad") return undefined;
  if (informe === "cambios") {
    const raw = (params ?? {}) as Record<string, unknown>;
    return {
      ventana: raw.ventana === "trimestre" ? "trimestre" : "mes",
      ...(isDate(raw.semana_a) ? { semana_a: raw.semana_a } : {}),
      ...(isDate(raw.semana_b) ? { semana_b: raw.semana_b } : {}),
    };
  }
  const raw = (params ?? {}) as Record<string, unknown>;
  if (informe === "decision") return typeof raw.oportunidad === "number" && Number.isInteger(raw.oportunidad) && raw.oportunidad > 0 ? { oportunidad: raw.oportunidad } : "invalid";
  if (!isDate(raw.desde) || !isDate(raw.hasta) || raw.desde > raw.hasta) return "invalid";
  return { desde: raw.desde, hasta: raw.hasta };
}

export type ReportAiResult = { ok: true; saved: SavedReportAi } | { ok: false; message: string };

const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * Comentario de Claude sobre un informe, solo al pedirlo. El informe se vuelve a calcular aquí
 * con el ámbito del usuario: no se fía de lo que haya en pantalla.
 */
export async function analyzeReportAction(informe: ReportId, params: ReportParams | null): Promise<ReportAiResult> {
  const user = await getCurrentUser();
  if (informe !== "direccion" && informe !== "cambios" && informe !== "fiabilidad" && informe !== "velocidad" && informe !== "salud" && informe !== "seguimiento" && informe !== "prioridad" && informe !== "decision" && !isPeriodReport(informe)) return { ok: false, message: "Informe desconocido." };
  const access = await reportAccess(informe);
  if (!access.ok) return { ok: false, message: access.message };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.CLAUDE_MODEL?.trim()) {
    return { ok: false, message: "El asistente no está configurado: faltan ANTHROPIC_API_KEY o CLAUDE_MODEL. Avisa a un administrador." };
  }
  const limit = dailyLimit();
  if ((await questionsToday(user.tenantId, user.id)) >= limit) return { ok: false, message: `Has llegado al límite de ${limit} peticiones al asistente por día.` };

  const clean = cleanParams(informe, params);
  if (clean === "invalid") return { ok: false, message: "Los parámetros del informe no son válidos." };
  const started = Date.now();
  const question = `[informe ${informe}]`;
  try {
    const report = await getCrmReport(user.tenantId, informe, clean);
    if (report.evaluable === false) return { ok: false, message: "Este informe no es evaluable con estos datos: no hay nada que comentar." };
    const { call, model } = reportCall(informe);
    const result = await analyzeReport({ report, model, call });
    await logQuestion({ tenantId: user.tenantId, userId: user.id, question, model, usage: result.usage, costUsd: result.costUsd, toolCalls: result.intentos, outcome: result.ok ? "ok" : "rechazada", durationMs: Date.now() - started });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.informe", entity: "crm_report", entityId: informe, detail: { resultado: result.ok ? "ok" : "rechazada", intentos: result.intentos, parametros: paramsKey(report) }, ip: await clientIp() });
    if (!result.ok) return { ok: false, message: result.message };
    await saveReportAi({ tenantId: user.tenantId, userId: user.id, informe, parametros: paramsKey(report), corte: report.corte, model, value: result.value });
    const saved = await latestReportAi(user.tenantId, informe, paramsKey(report));
    return saved ? { ok: true, saved } : { ok: false, message: "El comentario se ha preparado pero no se ha podido guardar. Vuelve a intentarlo." };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    console.error("Informe comercial con Claude:", error instanceof Error ? error.name : error);
    await logQuestion({ tenantId: user.tenantId, userId: user.id, question, model: process.env.CLAUDE_MODEL?.trim() ?? "", usage: EMPTY_USAGE, costUsd: null, toolCalls: 0, outcome: "error", durationMs: Date.now() - started });
    const message =
      error instanceof Anthropic.AuthenticationError
        ? "La clave de Claude no es válida. Avisa a un administrador."
        : error instanceof Anthropic.RateLimitError
          ? "Claude está recibiendo demasiadas peticiones. Espera un momento y vuelve a intentarlo."
          : "No se ha podido preparar el comentario. Vuelve a intentarlo en un momento.";
    return { ok: false, message };
  }
}
