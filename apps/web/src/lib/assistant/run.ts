import "server-only";

import Anthropic from "@anthropic-ai/sdk";

import { verifyNumbers } from "./numbers";
import { addUsage, costUsd, EMPTY_USAGE, type Usage } from "./pricing";
import { contextBlock, splitAnswer, SYSTEM_PROMPT, type AssistantContext } from "./prompt";
import { newToolContext, runTool, TOOLS, type QueryRecord, type Visualization } from "./tools";

type Message = Anthropic.Beta.BetaMessage;
type MessageParam = Anthropic.Beta.BetaMessageParam;

export type AssistantEvent =
  | { tipo: "estado"; texto: string }
  | { tipo: "respuesta"; texto: string; seguimiento: string[]; verificada: boolean }
  | { tipo: "grafica"; grafica: Visualization }
  | { tipo: "calculo"; consultas: QueryRecord[] }
  | { tipo: "error"; mensaje: string };

export type Outcome = "ok" | "sin_verificar" | "rechazada" | "error" | "limite";

export type RunSummary = {
  outcome: Outcome;
  model: string;
  usage: Usage;
  costUsd: number | null;
  toolCalls: number;
  /** Herramientas llamadas con sus parámetros: lo usa la batería de evaluación. */
  calls: { name: string; input: unknown }[];
  answer: string;
  unsupported: string[];
};

/** Una llamada al modelo. Se puede sustituir en las pruebas para no gastar tokens. */
export type ModelCall = (messages: MessageParam[]) => Promise<Message>;

const MAX_STEPS = 10;
const MAX_CORRECTIONS = 2;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

export class AssistantConfigError extends Error {}

/** ¿Hay clave de Claude y modelo? Sin ellos el asistente no responde y sus botones no se pintan. */
export function assistantConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY) && Boolean(process.env.CLAUDE_MODEL?.trim());
}

/** Lanza AssistantConfigError si falta la clave o el modelo. */
export function assertConfigured(): void {
  if (!process.env.ANTHROPIC_API_KEY) throw new AssistantConfigError("Falta la variable de entorno ANTHROPIC_API_KEY.");
  if (!process.env.CLAUDE_MODEL?.trim()) throw new AssistantConfigError("Falta la variable de entorno CLAUDE_MODEL.");
}

/**
 * Llamada real a Claude: SDK oficial, streaming, caché de prompts y respaldo ante rechazos.
 * Comprueba la configuración antes de tocar el motor: `assertConfigured` no hace ninguna llamada.
 */
export function anthropicCall(catalog: string): { call: ModelCall; model: string } {
  const model = process.env.CLAUDE_MODEL?.trim();
  if (!process.env.ANTHROPIC_API_KEY) throw new AssistantConfigError("Falta la variable de entorno ANTHROPIC_API_KEY.");
  if (!model) throw new AssistantConfigError("Falta la variable de entorno CLAUDE_MODEL.");
  const client = new Anthropic();
  const effort = EFFORTS.find((level) => level === process.env.ASSISTANT_EFFORT) ?? "medium";
  const call: ModelCall = (messages) =>
    client.beta.messages
      .stream({
        model,
        max_tokens: 16000,
        // El razonamiento lo decide el modelo; la profundidad se ajusta con el esfuerzo.
        thinking: { type: "adaptive" },
        output_config: { effort },
        // Instrucciones y herramientas son fijas: se guardan en caché entre preguntas.
        // El catálogo va detrás de las instrucciones y lleva la marca de caché: todo lo anterior
        // (herramientas, instrucciones y catálogo) se reutiliza entre preguntas.
        system: [
          { type: "text", text: SYSTEM_PROMPT },
          { type: "text", text: catalog, cache_control: { type: "ephemeral" } },
        ],
        tools: TOOLS,
        messages,
        // Si el modelo declina por sus salvaguardas, el servidor reintenta en el modelo de respaldo.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      })
      .finalMessage();
  return { call, model };
}

function usageOf(message: Message): Usage {
  return {
    input: message.usage.input_tokens,
    output: message.usage.output_tokens,
    cacheRead: message.usage.cache_read_input_tokens ?? 0,
    cacheWrite: message.usage.cache_creation_input_tokens ?? 0,
  };
}

function statusFor(name: string, input: unknown): string {
  const data = (input ?? {}) as Record<string, unknown>;
  switch (name) {
    case "consultar":
      return `Consultando ${Array.isArray(data.metricas) ? data.metricas.slice(0, 3).join(", ").replaceAll("_", " ") : "los datos"}`;
    case "valores_dimension":
      return data.busqueda ? `Buscando «${String(data.busqueda).slice(0, 40)}»` : "Buscando en los datos";
    case "detalle":
      return "Leyendo el detalle";
    case "prevision":
      return data.tipo === "tesoreria" ? "Leyendo la previsión de tesorería" : "Leyendo la previsión";
    case "simulador":
      return data.tipo === "probar" ? "Probando la hipótesis en el simulador" : "Leyendo el plan del simulador";
    case "mostrar_grafica":
      return "Preparando la gráfica";
    default:
      return "Trabajando";
  }
}

export type RunInput = {
  tenantId: string;
  /** Usuario de la sesión: lo necesita el simulador, que es por usuario. */
  userId?: string;
  question: string;
  /** Turnos anteriores, solo texto. */
  history: { role: "user" | "assistant"; text: string }[];
  context: AssistantContext;
  today: string;
  model: string;
  call: ModelCall;
  tokenLimit: number;
};

/**
 * Responde una pregunta. Va emitiendo el progreso y, al final, la respuesta ya verificada: el
 * texto no se enseña al usuario hasta comprobar que cada cifra sale de una herramienta.
 */
export async function* runAssistant(input: RunInput): AsyncGenerator<AssistantEvent, RunSummary> {
  const simulator = input.context.simulador;
  const tools = newToolContext(input.tenantId, {
    userId: input.userId ?? null,
    simulador: simulator ? { plan: simulator.plan, palancas: simulator.palancas ?? null } : null,
  });
  const given = `${input.question}\n${contextBlock(input.context, input.today)}`;
  const messages: MessageParam[] = [
    ...input.history.map((turn): MessageParam => ({ role: turn.role, content: turn.text })),
    { role: "user", content: `${contextBlock(input.context, input.today)}\n\n${input.question}` },
  ];
  let usage = EMPTY_USAGE;
  let corrections = 0;
  const calls: RunSummary["calls"] = [];
  const summary = (outcome: Outcome, answer = "", unsupported: string[] = []): RunSummary => ({
    outcome,
    model: input.model,
    usage,
    costUsd: costUsd(input.model, usage),
    toolCalls: calls.length,
    calls,
    answer,
    unsupported,
  });

  for (let step = 0; step < MAX_STEPS; step++) {
    const message = await input.call(messages);
    usage = addUsage(usage, usageOf(message));

    if (message.stop_reason === "refusal") {
      yield { tipo: "error", mensaje: "No puedo ayudar con esa petición. Prueba a reformularla." };
      return summary("rechazada");
    }

    const toolUses = message.content.filter((block): block is Anthropic.Beta.BetaToolUseBlock => block.type === "tool_use");
    if (toolUses.length > 0) {
      if (message.stop_reason === "max_tokens") {
        yield { tipo: "error", mensaje: "La respuesta se ha cortado antes de terminar. Prueba con una pregunta más concreta." };
        return summary("error");
      }
      if (usage.input + usage.output + usage.cacheRead + usage.cacheWrite > input.tokenLimit) {
        yield { tipo: "error", mensaje: "Esta pregunta necesita demasiados pasos. Prueba a dividirla en preguntas más concretas." };
        return summary("limite");
      }
      messages.push({ role: "assistant", content: message.content });
      for (const use of toolUses) yield { tipo: "estado", texto: statusFor(use.name, use.input) };
      // Las llamadas del mismo turno se ejecutan a la vez y vuelven juntas, en un solo mensaje.
      const results = await Promise.all(
        toolUses.map(async (use): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          calls.push({ name: use.name, input: use.input });
          const result = await runTool(use.name, use.input, tools);
          return { type: "tool_result", tool_use_id: use.id, content: result.content, is_error: result.isError || undefined };
        }),
      );
      messages.push({ role: "user", content: results });
      continue;
    }

    const text = message.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();
    if (!text) {
      yield { tipo: "error", mensaje: "El asistente no ha dado ninguna respuesta. Vuelve a intentarlo." };
      return summary("error");
    }
    const { answer, followUps } = splitAnswer(text);
    const check = verifyNumbers(answer, tools.data, given);

    if (!check.ok && corrections < MAX_CORRECTIONS) {
      corrections += 1;
      yield { tipo: "estado", texto: "Comprobando las cifras" };
      messages.push({ role: "assistant", content: message.content });
      messages.push({
        role: "user",
        content:
          `El servidor ha rechazado tu respuesta: estas cifras no aparecen en los resultados de las herramientas de esta conversación: ${check.unsupported.join(", ")}. ` +
          "Reescribe la respuesta completa usando solo cifras devueltas por las herramientas. Si necesitas una diferencia o un porcentaje, pide la consulta con `comparacion`; si no se puede obtener, quítala. No menciones esta corrección.",
      });
      continue;
    }

    const [visualization] = tools.visualizations;
    if (visualization) yield { tipo: "grafica", grafica: visualization };
    if (tools.records.length) {
      yield { tipo: "calculo", consultas: [...tools.records].sort((a, b) => a.id.localeCompare(b.id, "es", { numeric: true })) };
    }
    if (!check.ok) {
      // No se enseña un texto con cifras sin respaldo: se dice, y quedan los datos del motor.
      yield {
        tipo: "respuesta",
        texto:
          "No he podido verificar todas las cifras de mi respuesta contra los datos, así que no la muestro. " +
          (visualization ? "Abajo tienes los datos tal como los devuelve el motor. " : "") +
          "Prueba a reformular la pregunta o a hacerla más concreta.",
        seguimiento: [],
        verificada: false,
      };
      return summary("sin_verificar", answer, check.unsupported);
    }
    yield { tipo: "respuesta", texto: answer, seguimiento: followUps, verificada: true };
    return summary("ok", answer);
  }

  yield { tipo: "error", mensaje: "Esta pregunta necesita demasiados pasos. Prueba a dividirla en preguntas más concretas." };
  return summary("limite");
}
