import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";

import type { ToolCall } from "./ai-tool-loop";
import { generateDrafts, linkedinPayload, linkedinPrompt, type Author } from "./linkedin";
import { inputSchema } from "./linkedin-check";

type Message = Anthropic.Beta.BetaMessage;
const usage = { input_tokens: 1500, output_tokens: 900, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const reply = (input: unknown, id: string): Message => ({ content: [{ type: "tool_use", id, name: "entregar_borradores", input }], stop_reason: "tool_use", usage }) as unknown as Message;

const AUTHOR: Author = { id: 1, nombre: "Eugenia", tipo: "persona", voz: "Cercana y concreta.", activo: true };
const INPUT = inputSchema.parse({ autor_id: 1, publico: "Gerencia de obradores", sector: "Alimentación", objetivo: "abrir_conversacion", tema: "Pedidos de última hora", pregunta_mercado: "", hechos: "", hechos_autorizados: false, longitud: "corta" });
const d = (enfoque: string, q: string) => ({ enfoque, texto_publicable: `Una situación reconocible.\n\n${q}`, formato: "Texto", pregunta_final: q, hechos_utilizados: [] });
const OUTPUT = {
  autor: "Eugenia",
  publico: "Gerencia de obradores",
  objetivo: "Abrir conversación",
  borradores: [d("pregunta_operativa", "¿Quién confirma la hora de entrega?"), d("criterio_practico", "¿Qué dato pedís antes de comprometer?"), d("abrir_conversacion", "¿Qué os cuesta más conseguir?")],
  indice_recomendado: 2,
  motivo: "Pregunta fácil.",
  metrica_de_resultado: "Conversaciones iniciadas.",
};

function run(replies: Message[], names: string[] = []) {
  const queue = [...replies];
  const sent: unknown[][] = [];
  const call: ToolCall = async (messages) => {
    sent.push(structuredClone(messages));
    return queue.shift()!;
  };
  // Revisión de nombres del CRM simulada: avisa si algún texto contiene uno de `names`.
  const screen = async (_tenant: string, textos: Record<string, string>) =>
    Object.entries(textos).flatMap(([campo, value]) => names.filter((n) => value.includes(n)).map((termino) => ({ campo, termino, tipo: "cliente" })));
  return { sent, result: generateDrafts({ tenantId: "t", input: INPUT, author: AUTHOR, model: "claude-sonnet-5-5", call, screen }) };
}

describe("generateDrafts", () => {
  it("tres borradores válidos a la primera", async () => {
    const value = await run([reply(OUTPUT, "a")]).result;
    expect(value.ok).toBe(true);
  });
  it("si un borrador nombra a un cliente del CRM, se devuelve a Claude para generalizarlo", async () => {
    const named = { ...OUTPUT, borradores: [{ ...OUTPUT.borradores[0]!, texto_publicable: `En Galerías Monteverde lo vimos.\n\n${OUTPUT.borradores[0]!.pregunta_final}` }, ...OUTPUT.borradores.slice(1)] };
    const { result, sent } = run([reply(named, "a"), reply(OUTPUT, "b")], ["Galerías Monteverde"]);
    const value = await result;
    expect(value.ok).toBe(true);
    expect(value.intentos).toBe(2);
    expect(JSON.stringify(sent[1]!.at(-1))).toContain("generalízalo");
  });
});

describe("linkedinPayload", () => {
  it("lleva voz, longitud y nada más que el encargo", () => {
    const payload = linkedinPayload(INPUT, AUTHOR);
    expect(payload.longitud_maxima_caracteres).toBe(700);
    expect(payload.hechos_autorizados).toBeNull();
    expect(payload.autor.tipo).toContain("primera persona");
    expect(linkedinPrompt()).toContain("No nombres clientes");
  });
});
