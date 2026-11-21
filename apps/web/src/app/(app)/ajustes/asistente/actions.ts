"use server";

import { runEvalQuestion, type EvalResult } from "@/lib/assistant/eval";
import { EVAL_QUESTIONS } from "@/lib/assistant/eval-questions";
import { audit } from "@/lib/audit";
import { todayInMadrid } from "@/lib/periods";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";

/** Ejecuta una pregunta de la batería. La interfaz las pide de una en una para no agotar el tiempo. */
export async function evaluateQuestion(id: number): Promise<EvalResult> {
  const user = await requireRole("cliente_admin");
  if (!Number.isInteger(id) || !EVAL_QUESTIONS.some((question) => question.id === id)) {
    throw new Error("Pregunta de evaluación desconocida.");
  }
  if (id === EVAL_QUESTIONS[0]?.id) {
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "asistente.evaluacion",
      entity: "assistant",
      ip: await clientIp(),
    });
  }
  return runEvalQuestion(user.tenantId, id, todayInMadrid());
}
