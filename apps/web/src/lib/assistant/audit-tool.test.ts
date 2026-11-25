import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  class EngineError extends Error {
    constructor(
      readonly kind: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { EngineError, scope: { comercial: null as number | null } };
});

vi.mock("@/lib/engine", () => ({ EngineError: state.EngineError, engineFetch: vi.fn() }));
vi.mock("@/lib/scope", () => ({
  currentScope: async () => state.scope,
  restricted: () => new state.EngineError("restricted", "Tu usuario solo ve los datos de su cartera comercial."),
}));
vi.mock("@/lib/metrics", () => ({ queryMetrics: vi.fn() }));
vi.mock("@/lib/dashboard", () => ({ getEntries: vi.fn(), getInvoices: vi.fn() }));
vi.mock("@/lib/forecasts", () => ({ getForecasts: vi.fn() }));
vi.mock("@/lib/bi-plus", () => ({
  getLatestRun: vi.fn(),
  listFindings: vi.fn(),
  getFinding: vi.fn(),
  getPlan: vi.fn(),
  getDiagnostic: vi.fn(),
  getFiscal: vi.fn(),
}));

import { getDiagnostic, getFinding, getFiscal, getLatestRun, getPlan, listFindings } from "@/lib/bi-plus";

import { TOOLS, newToolContext, runTool } from "./tools";

const run = {
  id: 1,
  estado: "completa",
  corte: "2026-11-25",
  sincronizacion_id: 7,
  version_catalogo: 1,
  version_reglas: "2026-11-26.4",
  iniciado: "2026-11-25T10:00:00+00:00",
  finalizado: null,
  resultados: [{ regla: "G01", nombre: "Integridad", estado: "conforme", poblacion: 100, evaluados: 100, excepciones: 0, motivo: null }],
  cobertura: { total: 116, ejecutados: 1, conformes: 1, incidencias: 0, revision: 0, sin_resultado: 115 },
};

describe("herramienta auditoria del asistente", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.scope.comercial = null;
  });

  it("está declarada, es de solo lectura y no admite parámetros extra", () => {
    const tool = TOOLS.find((t) => t.name === "auditoria");
    expect(tool).toBeDefined();
    const schema = tool?.input_schema as unknown as { required: string[]; additionalProperties: boolean };
    expect(schema.required).toEqual(["tipo"]);
    expect(schema.additionalProperties).toBe(false);
    expect(tool?.description).toContain("solo lectura");
  });

  it("el resumen devuelve la cobertura del motor y guarda los datos para verificar las cifras", async () => {
    vi.mocked(getLatestRun).mockResolvedValue({ ejecucion: run, corte: { sincronizacion_id: 7, fin: null, cuadre_correcto: true }, hallazgos: { pendientes: 3, vencidos: 1, sin_responsable: 2 } } as never);
    const context = newToolContext("t1");
    const result = await runTool("auditoria", { tipo: "resumen" }, context);
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content)).toMatchObject({ ejecutada: true, cobertura: { total: 116, sin_resultado: 115 }, hallazgos: { pendientes: 3 } });
    expect(context.data).toHaveLength(1);
  });

  it("los hallazgos piden por defecto solo los que quedan por resolver", async () => {
    vi.mocked(listFindings).mockResolvedValue({ total: 0, pagina: 1, por_pagina: 25, hallazgos: [] } as never);
    await runTool("auditoria", { tipo: "hallazgos" }, newToolContext("t1"));
    const query = vi.mocked(listFindings).mock.calls[0]?.[1];
    expect(query?.estado).toEqual(["abierto", "en_revision", "confirmado", "accion_pendiente", "pendiente_verificacion"]);
    await runTool("auditoria", { tipo: "hallazgos", estado: ["cerrado"], severidad: ["critica"], regla: "G01" }, newToolContext("t1"));
    expect(vi.mocked(listFindings).mock.calls[1]?.[1]).toMatchObject({ estado: ["cerrado"], severidad: ["critica"], regla: ["G01"] });
  });

  it("una ficha sin id se rechaza y con id se pide al motor", async () => {
    const missing = await runTool("auditoria", { tipo: "hallazgo" }, newToolContext("t1"));
    expect(missing.isError).toBe(true);
    expect(getFinding).not.toHaveBeenCalled();
    vi.mocked(getFinding).mockRejectedValue(new state.EngineError("rejected", "Ese hallazgo no existe."));
    const result = await runTool("auditoria", { tipo: "hallazgo", id: 99 }, newToolContext("t1"));
    expect(result).toEqual({ content: "El motor no ha podido responder: Ese hallazgo no existe.", isError: true });
  });

  it("quien solo ve su cartera comercial no accede a nada de BI+", async () => {
    state.scope.comercial = 7;
    for (const tipo of ["resumen", "hallazgos", "plan", "diagnostico", "fiscal"] as const) {
      const result = await runTool("auditoria", { tipo }, newToolContext("t1"));
      expect(result.isError, tipo).toBe(true);
      expect(result.content).toContain("No disponible para este usuario");
    }
    for (const fn of [getLatestRun, listFindings, getPlan, getDiagnostic, getFiscal]) expect(fn).not.toHaveBeenCalled();
  });

  it("sin acceso al módulo, el error del motor llega como «no disponible»", async () => {
    vi.mocked(getPlan).mockRejectedValue(new state.EngineError("restricted", "Tu usuario no tiene acceso a Sentidiño BI+."));
    const result = await runTool("auditoria", { tipo: "plan" }, newToolContext("t1"));
    expect(result.isError).toBe(true);
    expect(result.content).toContain("No disponible para este usuario");
  });

  it("rechaza parámetros que no existen o fuera de rango", async () => {
    expect((await runTool("auditoria", { tipo: "borrar" }, newToolContext("t1"))).isError).toBe(true);
    expect((await runTool("auditoria", { tipo: "hallazgos", limite: 500 }, newToolContext("t1"))).isError).toBe(true);
    expect((await runTool("auditoria", { tipo: "hallazgos", regla: "'; DROP" }, newToolContext("t1"))).isError).toBe(true);
    expect((await runTool("auditoria", { tipo: "resumen", extra: 1 }, newToolContext("t1"))).isError).toBe(true);
  });
});
