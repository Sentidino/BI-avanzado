import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { proposePrompt, proposeReport, type ProposeCall } from "./propose";
import { reportSchema } from "./schema";

type Message = Anthropic.Beta.BetaMessage;
const usage = { input_tokens: 2000, output_tokens: 600, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 };
const propose = (informe: unknown, id = "t1"): Message =>
  ({ content: [{ type: "tool_use", id, name: "proponer_informe", input: { informe, explicacion: "Margen por comercial y familia." } }], stop_reason: "tool_use", usage }) as unknown as Message;
const text = (value: string, stop = "end_turn"): Message => ({ content: [{ type: "text", text: value }], stop_reason: stop, usage }) as unknown as Message;

const GOOD = {
  esquema: 1,
  slug: "margen-por-comercial",
  titulo: "Margen por comercial",
  elementos: [{ id: "comerciales", tipo: "grafica", forma: "barras", pos: { x: 0, y: 0, w: 6, h: 3 }, metrica: "margen_pedidos", dimension: "comercial" }],
};
const BAD = { ...GOOD, elementos: [{ ...GOOD.elementos[0], metrica: "margen_inventado" }] };

/** Validación de prueba: el esquema real y un catálogo de una sola métrica. */
const validate = async (input: unknown) => {
  const parsed = reportSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, errores: ["informe: formato no válido"] };
  const element = parsed.data.elementos[0];
  const metric = element && "metrica" in element ? element.metrica : null;
  return metric === "margen_pedidos"
    ? { ok: true as const, config: parsed.data }
    : { ok: false as const, errores: [`comerciales: la métrica «${metric}» no existe en el catálogo.`] };
};

function run(replies: Message[]) {
  const sent: unknown[][] = [];
  const queue = [...replies];
  const call: ProposeCall = async (messages) => {
    sent.push(structuredClone(messages));
    const next = queue.shift();
    if (!next) throw new Error("sin respuestas");
    return next;
  };
  return proposeReport({ description: "Margen por comercial", model: "claude-sonnet-5-5", call, validate }).then((result) => ({ result, sent }));
}

describe("proponer un informe con IA", () => {
  it("devuelve la configuración ya validada, con su coste", async () => {
    const { result } = await run([propose(GOOD)]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.slug).toBe("margen-por-comercial");
    expect(result.explicacion).toContain("Margen por comercial");
    expect(result.intentos).toBe(1);
    expect(result.costUsd).toBeGreaterThan(0);
  });

  it("si la propuesta no es válida, devuelve los errores a Claude y acepta la corrección", async () => {
    const { result, sent } = await run([propose(BAD, "t1"), propose(GOOD, "t2")]);
    expect(result.ok).toBe(true);
    expect(result.intentos).toBe(2);
    const feedback = JSON.stringify(sent[1]?.at(-1));
    expect(feedback).toContain("margen_inventado");
    expect(feedback).toContain('"is_error":true');
    expect(feedback).toContain('"tool_use_id":"t1"');
    // El coste suma los dos intentos.
    expect(result.usage.output).toBe(1200);
  });

  it("nunca devuelve un informe sin validar: tras tres intentos fallidos, error con el motivo", async () => {
    const { result } = await run([propose(BAD), propose(BAD), propose(BAD)]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.intentos).toBe(3);
    expect(result.errores?.[0]).toContain("no existe en el catálogo");
  });

  it("si Claude responde con texto o declina, no hay informe", async () => {
    const asked = await run([text("¿Qué periodo quieres ver?")]);
    expect(asked.result.ok).toBe(false);
    if (!asked.result.ok) expect(asked.result.message).toContain("periodo");
    const refused = await run([text("", "refusal")]);
    expect(refused.result.ok).toBe(false);
  });

  it("las instrucciones llevan el formato y un ejemplo que cumple el esquema", () => {
    const prompt = proposePrompt();
    expect(prompt).toContain("proponer_informe");
    const example = prompt.slice(prompt.indexOf("# Ejemplo de informe válido") + 28);
    expect(reportSchema.safeParse(JSON.parse(example)).success).toBe(true);
  });
});
