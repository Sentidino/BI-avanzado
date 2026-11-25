import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { addUsage, costUsd, EMPTY_USAGE, type Usage } from "@/lib/assistant/pricing";

/**
 * Bucle común de las piezas del CRM que escribe Claude (guion de llamada e informes): Claude
 * responde con una herramienta; el servidor lo comprueba y, si algo falla, le devuelve los
 * errores para que lo corrija, hasta tres intentos. Nunca devuelve algo que no haya pasado.
 */
type Message = Anthropic.Beta.BetaMessage;
type MessageParam = Anthropic.Beta.BetaMessageParam;
export type ToolCall = (messages: MessageParam[]) => Promise<Message>;

const MAX_ATTEMPTS = 3;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export type LoopResult<T> =
  | { ok: true; value: T; usage: Usage; costUsd: number | null; intentos: number }
  | { ok: false; message: string; errores?: string[]; usage: Usage; costUsd: number | null; intentos: number };

const usageOf = (message: Message): Usage => ({
  input: message.usage.input_tokens,
  output: message.usage.output_tokens,
  cacheRead: message.usage.cache_read_input_tokens ?? 0,
  cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
});

/** Llamada real a Claude con una herramienta. Mismo modelo y opciones que el asistente. */
export function toolCall(system: string, tool: Anthropic.Beta.BetaTool): { call: ToolCall; model: string } {
  const model = process.env.CLAUDE_MODEL?.trim() ?? "";
  const client = new Anthropic();
  const effort = EFFORTS.find((level) => level === process.env.ASSISTANT_EFFORT) ?? "medium";
  const call: ToolCall = (messages) =>
    client.beta.messages
      .stream({
        model,
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort },
        // Las instrucciones son iguales en todas las peticiones: van en caché.
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools: [tool],
        messages,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      })
      .finalMessage();
  return { call, model };
}

export async function checkedToolLoop<T>(input: {
  tool: string;
  prompt: string;
  model: string;
  call: ToolCall;
  check: (toolInput: unknown) => Checked<T> | Promise<Checked<T>>;
  /** Qué se devuelve al usuario si no hay forma de conseguir algo válido. */
  failure: string;
}): Promise<LoopResult<T>> {
  const messages: MessageParam[] = [{ role: "user", content: input.prompt }];
  let usage = EMPTY_USAGE;
  let lastErrors: string[] = [];
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const message = await input.call(messages);
    usage = addUsage(usage, usageOf(message));
    const done = { usage, costUsd: costUsd(input.model, usage), intentos: attempt };
    if (message.stop_reason === "refusal") return { ok: false, message: "Claude no ha podido atender esta petición.", ...done };
    const use = message.content.find((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use" && block.name === input.tool);
    if (!use) return { ok: false, message: `${input.failure} Vuelve a intentarlo.`, ...done };
    const checked = await input.check(use.input);
    if (checked.ok) return { ok: true, value: checked.value, ...done };
    lastErrors = checked.errors;
    messages.push({ role: "assistant", content: message.content });
    messages.push({
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: use.id,
          is_error: true,
          content: `No es válido. Corrige esto y vuelve a llamar a ${input.tool} con todo el contenido:\n- ${checked.errors.join("\n- ")}`,
        },
      ],
    });
  }
  return { ok: false, message: `${input.failure} Vuelve a intentarlo.`, errores: lastErrors, usage, costUsd: costUsd(input.model, usage), intentos: MAX_ATTEMPTS };
}
