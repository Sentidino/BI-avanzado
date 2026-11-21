import type Anthropic from "@anthropic-ai/sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/metrics", () => ({ queryMetrics: vi.fn() }));
vi.mock("@/lib/dashboard", () => ({ getEntries: vi.fn(), getInvoices: vi.fn() }));
vi.mock("@/lib/engine", () => ({
  EngineError: class EngineError extends Error {},
  engineFetch: vi.fn(),
}));

import { queryMetrics } from "@/lib/metrics";

import { splitAnswer } from "./prompt";
import { runAssistant, type AssistantEvent, type ModelCall, type RunSummary } from "./run";

type Message = Anthropic.Beta.BetaMessage;
type Param = Anthropic.Beta.BetaMessageParam;

const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 500, cache_creation_input_tokens: 0 };
const toolUse = (name: string, input: unknown): Message =>
  ({ content: [{ type: "tool_use", id: `t_${name}`, name, input }], stop_reason: "tool_use", usage }) as unknown as Message;
const text = (value: string, stop = "end_turn"): Message =>
  ({ content: [{ type: "text", text: value }], stop_reason: stop, usage }) as unknown as Message;

const RESULT = {
  filas: [
    {
      periodo: null,
      dimensiones: {},
      valores: { ingresos: "58590.23" },
      comparacion: { ingresos: "50000" },
      variacion: { ingresos: { absoluta: "8590.23", porcentaje: "17.18046" } },
    },
  ],
  metadatos: {
    metricas: { ingresos: { nombre: "Ingresos", unidad: "moneda", sentido: "sube_bueno", formula: "línea ingresos", foto_actual: false } },
    dimensiones: {},
    periodo: { desde: "2026-01-01", hasta: "2026-12-31" },
    comparacion: "anio_anterior",
    periodo_comparacion: { desde: "2025-01-01", hasta: "2025-12-31" },
    granularidad: null,
    ultima_sincronizacion: "2026-11-21T03:17:00+00:00",
    fiable: true,
    truncado: false,
    consultas: [],
  },
};
const QUERY = { metricas: ["ingresos"], periodo: { desde: "2026-01-01", hasta: "2026-12-31" }, comparacion: "anio_anterior" };

async function run(replies: Message[], options: { tokenLimit?: number } = {}) {
  const sent: Param[][] = [];
  const queue = [...replies];
  const call: ModelCall = async (messages) => {
    sent.push(structuredClone(messages));
    const next = queue.shift();
    if (!next) throw new Error("el modelo de prueba se ha quedado sin respuestas");
    return next;
  };
  const generator = runAssistant({
    tenantId: "t1",
    question: "¿Cuánto hemos ingresado este año?",
    history: [],
    context: { pagina: "Resumen ejecutivo", periodo: { desde: "2026-01-01", hasta: "2026-12-31" } },
    today: "2026-11-21",
    model: "claude-sonnet-5-5",
    call,
    tokenLimit: options.tokenLimit ?? 250_000,
  });
  const events: AssistantEvent[] = [];
  let next = await generator.next();
  while (!next.done) {
    events.push(next.value);
    next = await generator.next();
  }
  return { events, summary: next.value as RunSummary, sent };
}

beforeEach(() => {
  vi.mocked(queryMetrics).mockReset().mockResolvedValue(RESULT as never);
});

describe("runAssistant", () => {
  it("responde con cifras de las herramientas y explica cómo se calculó", async () => {
    const { events, summary, sent } = await run([
      toolUse("consultar", QUERY),
      text("Este año se han ingresado 58.590,23 €, un 17,2 % más que en 2025 (8.590 € más).\n\nPreguntas de seguimiento:\n- ¿Qué clientes aportan más?\n- ¿Cómo ha evolucionado por meses?\n- ¿Y el margen?"),
    ]);
    expect(summary.outcome).toBe("ok");
    expect(summary.toolCalls).toBe(1);
    expect(summary.calls[0]).toEqual({ name: "consultar", input: QUERY });
    expect(events.map((e) => e.tipo)).toEqual(["estado", "calculo", "respuesta"]);
    const answer = events.at(-1) as Extract<AssistantEvent, { tipo: "respuesta" }>;
    expect(answer.verificada).toBe(true);
    expect(answer.texto).toContain("58.590,23 €");
    expect(answer.texto).not.toContain("seguimiento");
    expect(answer.seguimiento).toHaveLength(3);
    const how = events[1] as Extract<AssistantEvent, { tipo: "calculo" }>;
    expect(how.consultas[0]).toMatchObject({ comparacion: "anio_anterior", metricas: [{ id: "ingresos", formula: "línea ingresos" }] });
    // El motor recibe el tenant de la sesión, no uno que venga de Claude.
    expect(vi.mocked(queryMetrics).mock.calls[0]?.[0]).toBe("t1");
    // El contexto del panel viaja con la pregunta; el resultado vuelve en un único mensaje.
    expect(JSON.stringify(sent[0])).toContain("Periodo seleccionado en el panel: del 2026-01-01 al 2026-12-31");
    expect(sent[1]?.at(-1)).toMatchObject({ role: "user", content: [{ type: "tool_result", tool_use_id: "t_consultar" }] });
    // 2 llamadas x (1000 + 200 + 500 leídos de caché) a precio de Sonnet 5.5.
    expect(summary.costUsd).toBeCloseTo((2000 * 2 + 400 * 10 + 1000 * 0.1) / 1_000_000, 9);
  });

  it("rechaza una cifra inventada y pide a Claude que la corrija", async () => {
    const { events, summary, sent } = await run([
      toolUse("consultar", QUERY),
      text("Se han ingresado 58.590 € y el año que viene serán 70.000 €."),
      text("Este año se han ingresado 58.590 €."),
    ]);
    expect(summary.outcome).toBe("ok");
    const correction = sent[2]?.at(-1);
    expect(correction?.role).toBe("user");
    expect(String(correction?.content)).toContain("70.000 €");
    const answer = events.at(-1) as Extract<AssistantEvent, { tipo: "respuesta" }>;
    expect(answer.texto).toBe("Este año se han ingresado 58.590 €.");
    expect(JSON.stringify(events)).not.toContain("70.000");
  });

  it("si Claude insiste en una cifra sin respaldo, no se muestra", async () => {
    const invented = text("Calculo que serán 70.000 €.");
    const { events, summary } = await run([toolUse("consultar", QUERY), invented, invented, invented]);
    expect(summary.outcome).toBe("sin_verificar");
    expect(summary.unsupported).toEqual(["70.000 €"]);
    const answer = events.at(-1) as Extract<AssistantEvent, { tipo: "respuesta" }>;
    expect(answer.verificada).toBe(false);
    expect(JSON.stringify(events)).not.toContain("70.000");
  });

  it("una respuesta sin datos ni cifras pasa sin consultar nada", async () => {
    const { summary, events } = await run([text("Eso no se puede responder con las métricas disponibles. Lo más parecido es el margen bruto.")]);
    expect(summary).toMatchObject({ outcome: "ok", toolCalls: 0 });
    expect(events.map((e) => e.tipo)).toEqual(["respuesta"]);
  });

  it("no ejecuta herramientas tras un rechazo ni pasado el tope de tokens", async () => {
    const refused = await run([{ ...toolUse("consultar", QUERY), stop_reason: "refusal" } as Message]);
    expect(refused.summary.outcome).toBe("rechazada");
    expect(queryMetrics).not.toHaveBeenCalled();
    const capped = await run([toolUse("consultar", QUERY)], { tokenLimit: 100 });
    expect(capped.summary.outcome).toBe("limite");
    expect(queryMetrics).not.toHaveBeenCalled();
  });

  it("un error del motor vuelve a Claude como error de la herramienta", async () => {
    vi.mocked(queryMetrics).mockRejectedValueOnce(new (await import("@/lib/engine")).EngineError("rejected" as never, "La métrica «ventas» no existe."));
    const { sent, summary } = await run([toolUse("consultar", { ...QUERY, metricas: ["ventas"] }), text("No existe una métrica llamada así; la más cercana es la facturación.")]);
    expect(summary.outcome).toBe("ok");
    expect(sent[1]?.at(-1)).toMatchObject({ content: [{ type: "tool_result", is_error: true }] });
  });

  it("rechaza parámetros que no cumplen el esquema", async () => {
    const { sent } = await run([toolUse("consultar", { metricas: ["ingresos"], periodo: { desde: "ayer", hasta: "hoy" }, sql: "DROP TABLE" }), text("No he podido consultarlo.")]);
    expect(queryMetrics).not.toHaveBeenCalled();
    expect(JSON.stringify(sent[1]?.at(-1))).toContain("Parámetros no válidos");
  });
});

describe("splitAnswer", () => {
  it("separa las preguntas de seguimiento", () => {
    expect(splitAnswer("Hola.\n\nPreguntas de seguimiento:\n- Una pregunta\n- Otra pregunta\n- Y otra más\n- Sobra")).toEqual({
      answer: "Hola.",
      followUps: ["Una pregunta", "Otra pregunta", "Y otra más"],
    });
    expect(splitAnswer("Sin preguntas.")).toEqual({ answer: "Sin preguntas.", followUps: [] });
  });
});

describe("consultas en paralelo", () => {
  it("cada consulta conserva su identificador aunque el motor responda en otro orden", async () => {
    const monthly = { ...RESULT, metadatos: { ...RESULT.metadatos, granularidad: "mes" }, filas: [{ ...RESULT.filas[0], periodo: "2026-01-01" }] };
    vi.mocked(queryMetrics)
      .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(monthly as never), 30)))
      .mockResolvedValueOnce(RESULT as never);
    const both = {
      content: [
        { type: "tool_use", id: "a", name: "consultar", input: { ...QUERY, granularidad: "mes" } },
        { type: "tool_use", id: "b", name: "consultar", input: QUERY },
      ],
      stop_reason: "tool_use",
      usage,
    } as unknown as Message;
    const { events } = await run([both, toolUse("mostrar_grafica", { consulta_id: "c1", tipo: "lineas", titulo: "Ingresos por mes" }), text("Ahí tienes la evolución.")]);
    const chart = events.find((e) => e.tipo === "grafica") as Extract<AssistantEvent, { tipo: "grafica" }>;
    expect(chart.grafica).toMatchObject({ tipo: "lineas", granularidad: "mes" });
  });
});
