"use server";

import Anthropic from "@anthropic-ai/sdk";

import { dailyLimit, logQuestion, questionsToday } from "@/lib/assistant/usage";
import { audit } from "@/lib/audit";
import { alertAudience } from "@/lib/crm-alerts";
import { getCallContext } from "@/lib/crm-call";
import { latestPrep, prepCall, preparePrep, savePrep, type SavedPrep } from "@/lib/crm-call-prep";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { getCurrentUser } from "@/lib/session";

export type PrepActionResult = { ok: true; saved: SavedPrep } | { ok: false; message: string };

/**
 * Prepara la llamada con Claude. Se ejecuta solo al pulsar el botón (decisión de Sentidiño: Claude
 * solo al pedirlo). Cuenta contra el mismo límite diario que el asistente y queda en el registro.
 */
export async function prepareCallAction(oportunidad: number): Promise<PrepActionResult> {
  const user = await getCurrentUser();
  if (!Number.isInteger(oportunidad) || oportunidad <= 0) return { ok: false, message: "Elige una oportunidad." };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.CLAUDE_MODEL?.trim()) {
    return { ok: false, message: "El asistente no está configurado: faltan ANTHROPIC_API_KEY o CLAUDE_MODEL. Avisa a un administrador." };
  }
  const audience = await alertAudience();
  if (audience.kind === "ninguno") return { ok: false, message: "«Preparar la llamada» es para comerciales con cartera y para la administración." };
  const limit = dailyLimit();
  if ((await questionsToday(user.tenantId, user.id)) >= limit) {
    return { ok: false, message: `Has llegado al límite de ${limit} peticiones al asistente por día. Mañana podrás seguir.` };
  }

  const started = Date.now();
  try {
    // La ficha se vuelve a leer aquí, con el ámbito del usuario: no se fía de lo que haya en pantalla.
    const context = await getCallContext(user.tenantId, audience, oportunidad);
    if (!context) return { ok: false, message: "La oportunidad no existe, está cerrada o no es de tu cartera." };
    const { call, model } = prepCall();
    const result = await preparePrep({ context, audience: audience.kind === "comercial" ? "comercial" : "administracion", model, call });
    await logQuestion({
      tenantId: user.tenantId,
      userId: user.id,
      question: `[llamada] oportunidad ${oportunidad}`,
      model,
      usage: result.usage,
      costUsd: result.costUsd,
      toolCalls: result.intentos,
      outcome: result.ok ? "ok" : "rechazada",
      durationMs: Date.now() - started,
    });
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "crm.llamada",
      entity: "crm.lead",
      entityId: String(oportunidad),
      detail: { resultado: result.ok ? "ok" : "rechazada", intentos: result.intentos },
      ip: await clientIp(),
    });
    if (!result.ok) return { ok: false, message: result.message };
    await savePrep({ tenantId: user.tenantId, userId: user.id, oportunidad, corte: context.corte, model, prep: result.prep });
    const saved = await latestPrep(user.tenantId, oportunidad);
    return saved ? { ok: true, saved } : { ok: false, message: "El guion se ha preparado pero no se ha podido guardar. Vuelve a intentarlo." };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    const message =
      error instanceof Anthropic.AuthenticationError
        ? "La clave de Claude no es válida. Avisa a un administrador."
        : error instanceof Anthropic.RateLimitError
          ? "Claude está recibiendo demasiadas peticiones. Espera un momento y vuelve a intentarlo."
          : "No se ha podido preparar la llamada. Vuelve a intentarlo en un momento.";
    console.error("Preparar la llamada:", error instanceof Error ? error.name : error);
    await logQuestion({
      tenantId: user.tenantId,
      userId: user.id,
      question: `[llamada] oportunidad ${oportunidad}`,
      model: process.env.CLAUDE_MODEL?.trim() ?? "",
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      costUsd: null,
      toolCalls: 0,
      outcome: "error",
      durationMs: Date.now() - started,
    });
    return { ok: false, message };
  }
}
