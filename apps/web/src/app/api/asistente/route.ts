import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

import { anthropicCall, assertConfigured, AssistantConfigError, runAssistant, type AssistantEvent, type Outcome } from "@/lib/assistant/run";
import { catalogText } from "@/lib/assistant/tools";
import { EngineError } from "@/lib/engine";
import { EMPTY_USAGE } from "@/lib/assistant/pricing";
import { conversationTokenLimit, dailyLimit, logQuestion, questionsToday } from "@/lib/assistant/usage";
import { todayInMadrid } from "@/lib/periods";
import { auditView } from "@/lib/audit";
import { clientIp } from "@/lib/request";
import { getApiUser } from "@/lib/session";

// Una pregunta puede encadenar varias consultas al motor.
export const maxDuration = 120;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bodySchema = z
  .object({
    pregunta: z.string().trim().min(2).max(1000),
    historial: z
      .array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(6000) }).strict())
      .max(12)
      .default([]),
    contexto: z
      .object({
        pagina: z.string().max(80).optional(),
        periodo: z.object({ desde: date, hasta: date }).strict().optional(),
        comparacion: z.string().max(40).optional(),
        empresa: z.string().regex(/^\d{1,9}$/).optional(),
        filtros: z.record(z.string().max(30), z.string().max(80)).optional(),
        elemento: z.string().max(160).optional(),
        // Simulador: el plan de la página y las palancas que el usuario tiene movidas. El motor
        // valida las palancas enteras; aquí solo se acota el tamaño de lo que se acepta.
        simulador: z
          .object({
            plan: z.number().int().positive(),
            palancas: z.record(z.string().max(40), z.unknown()).refine((value) => JSON.stringify(value).length <= 20_000, "Demasiadas palancas.").optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .default({}),
  })
  .strict();

const json = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(request: Request): Promise<Response> {
  const user = await getApiUser();
  if (!user) return json(401, "Inicia sesión para usar el asistente.");

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return json(400, "La pregunta no es válida.");
  const { pregunta, historial, contexto } = parsed.data;

  try {
    assertConfigured();
  } catch (error) {
    if (error instanceof AssistantConfigError) {
      return json(503, "El asistente no está configurado todavía. Pide a un administrador que añada la clave de Claude.");
    }
    throw error;
  }

  const limit = dailyLimit();
  if ((await questionsToday(user.tenantId, user.id)) >= limit) {
    return json(429, `Has llegado al límite de ${limit} preguntas por día. Mañana podrás seguir preguntando.`);
  }

  let model: ReturnType<typeof anthropicCall>;
  try {
    model = anthropicCall(await catalogText(user.tenantId));
  } catch (error) {
    if (error instanceof EngineError || error instanceof z.ZodError) {
      return json(503, "El motor de cálculo no responde ahora. Vuelve a intentarlo en un momento.");
    }
    throw error;
  }

  const ip = await clientIp();
  const started = Date.now();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AssistantEvent | { tipo: "fin" }) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      const log = async (outcome: Outcome, summary?: { usage: typeof EMPTY_USAGE; costUsd: number | null; toolCalls: number }) => {
        // La pregunta completa queda en assistant_log; en la auditoría, quién preguntó y un extracto.
        await auditView({
          tenantId: user.tenantId,
          userId: user.id,
          action: "asistente.pregunta",
          entity: "assistant",
          entityId: "pregunta",
          detail: { pregunta: pregunta.slice(0, 200), resultado: outcome },
          ip,
        });
        await logQuestion({
          tenantId: user.tenantId,
          userId: user.id,
          question: pregunta,
          model: model.model,
          usage: summary?.usage ?? EMPTY_USAGE,
          costUsd: summary?.costUsd ?? null,
          toolCalls: summary?.toolCalls ?? 0,
          outcome,
          durationMs: Date.now() - started,
        });
      };
      try {
        const run = runAssistant({
          // El tenant sale de la sesión: el asistente ve lo mismo que el usuario en el dashboard.
          tenantId: user.tenantId,
          userId: user.id,
          question: pregunta,
          history: historial,
          context: contexto,
          today: todayInMadrid(),
          model: model.model,
          call: model.call,
          tokenLimit: conversationTokenLimit(),
        });
        let next = await run.next();
        while (!next.done) {
          send(next.value);
          next = await run.next();
        }
        await log(next.value.outcome, next.value);
      } catch (error) {
        const message =
          error instanceof Anthropic.AuthenticationError
            ? "La clave de Claude no es válida. Avisa a un administrador."
            : error instanceof Anthropic.RateLimitError
              ? "Claude está recibiendo demasiadas peticiones. Espera un momento y vuelve a intentarlo."
              : error instanceof Anthropic.APIError
                ? "Claude no ha podido responder ahora. Vuelve a intentarlo en un momento."
                : "Ha fallado algo al preparar la respuesta. Vuelve a intentarlo.";
        if (!(error instanceof Anthropic.APIError)) console.error("Asistente:", error instanceof Error ? error.name : error);
        send({ tipo: "error", mensaje: message });
        await log("error");
      } finally {
        send({ tipo: "fin" });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
