import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";

import type { ToolCall } from "./ai-tool-loop";
import { analyzeReport, reportPayload, reportPrompt } from "./crm-report-ai";
import type { CrmReport } from "./crm-reports";

type Message = Anthropic.Beta.BetaMessage;
const usage = { input_tokens: 4000, output_tokens: 700, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
const reply = (input: unknown, id: string): Message => ({ content: [{ type: "tool_use", id, name: "entregar_informe", input }], stop_reason: "tool_use", usage }) as unknown as Message;

const REPORT: CrmReport = {
  informe: "direccion",
  titulo: "Dirección comercial y previsión por comercial",
  pregunta: "¿Quién tiene cobertura suficiente?",
  corte: "2026-11-24",
  alcance: "Toda la empresa.",
  tablas: [
    {
      id: "prevision-mes",
      titulo: "Este mes",
      columnas: [{ id: "nombre", label: "Comercial", kind: "text" }],
      filas: [{ nivel: "Comercial", nombre: "Beatriz", comercial_id: 7, objetivo: "30000.00", prevision: "15000.00", cobertura: "0.5000", deficit: "15000.00" }],
      pie: { nombre: "Total empresa", prevision: "17000.00", cobertura: null },
    },
  ],
  comerciales: [{ id: 7, nombre: "Beatriz" }],
  limitaciones: [],
};

const GOOD = {
  resumen: "Beatriz cubre el 50 % de su objetivo del mes. Le faltan 15.000 €.",
  destacados: [],
  acciones: [{ accion: "Revisar con Beatriz las dos mayores operaciones.", responsable_id: 7, fecha_propuesta: "2026-11-26", resultado_buscado: "Fechas confirmadas.", evidencias: ["tabla:prevision-mes"] }],
  decision: null,
  limitaciones: ["Sin objetivo de empresa: la cobertura total es No evaluable."],
};

function run(replies: Message[]) {
  const sent: unknown[][] = [];
  const queue = [...replies];
  const call: ToolCall = async (messages) => {
    sent.push(structuredClone(messages));
    const next = queue.shift();
    if (!next) throw new Error("sin respuestas");
    return next;
  };
  return { sent, result: analyzeReport({ report: REPORT, model: "claude-sonnet-5-5", call }) };
}

describe("analyzeReport", () => {
  it("rechaza una cifra calculada por Claude y acepta la corrección", async () => {
    const computed = { ...GOOD, resumen: "Al equipo le faltan 13.000 € para el objetivo." };
    const { result, sent } = run([reply(computed, "a"), reply(GOOD, "b")]);
    const value = await result;
    expect(value.ok).toBe(true);
    expect(value.intentos).toBe(2);
    expect(JSON.stringify(sent[1]!.at(-1))).toContain("13.000 €");
  });
  it("tras tres intentos sin pasar, error y nada que enseñar", async () => {
    const bad = { ...GOOD, acciones: [{ ...GOOD.acciones[0], responsable_id: 99 }] };
    const value = await run([reply(bad, "a"), reply(bad, "b"), reply(bad, "c")]).result;
    expect(value.ok).toBe(false);
  });
});

describe("reportPayload y prompt", () => {
  it("envía tablas, comerciales y referencias; el prompt prohíbe calcular", () => {
    const payload = reportPayload(REPORT);
    expect(payload.referencias).toEqual(["tabla:prevision-mes", "comercial:7"]);
    expect(payload.contexto.dia_semana_corte).toBe("martes");
    expect(reportPrompt("direccion")).toContain("no las repitas ni calcules cifras nuevas");
    expect(reportPrompt("cambios")).toContain("desplazadas_repetidamente");
  });
});
