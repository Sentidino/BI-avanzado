import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scope", () => ({
  currentScope: async () => ({ comercial: null }),
  currentModules: async () => ["finanzas", "crm"],
  requireModuleData: async () => undefined,
  scopedFilters: (_scope: unknown, _metrics: unknown, filters: unknown) => filters,
  restricted: () => new Error("restringido"),
  RESTRICTED_MESSAGE: "restringido",
}));

vi.mock("@/lib/metrics", () => ({ queryMetrics: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/simulador", () => ({ getSimLabForPlan: vi.fn(), listSimScenarios: vi.fn(), compareSimScenarios: vi.fn(), simHelpEnabled: vi.fn() }));

import { evalPeriod, samePeriod } from "./eval";
import { EVAL_QUESTIONS } from "./eval-questions";

describe("batería de evaluación", () => {
  it("tiene 40 preguntas con identificador único", () => {
    expect(EVAL_QUESTIONS).toHaveLength(40);
    expect(new Set(EVAL_QUESTIONS.map((q) => q.id)).size).toBe(40);
    expect(new Set(EVAL_QUESTIONS.map((q) => q.pregunta)).size).toBe(40);
  });
  it("cada pregunta con desglose declara su dimensión", () => {
    for (const question of EVAL_QUESTIONS) {
      if (question.cifra === "mayor" || typeof question.cifra === "object") expect(question.dimension, question.pregunta).toBeTruthy();
      if (question.cifra === "variacion") expect(question.comparacion, question.pregunta).toBeTruthy();
      if (question.cifra === "ninguna") expect(question.metricas).toEqual([]);
      else expect(question.metricas.length).toBeGreaterThan(0);
    }
  });
  it("resuelve los periodos respecto a hoy", () => {
    expect(evalPeriod("anio", "2026-11-21")).toEqual({ desde: "2026-01-01", hasta: "2026-12-31" });
    expect(evalPeriod("anio_anterior", "2026-11-21")).toEqual({ desde: "2025-01-01", hasta: "2025-12-31" });
    expect(evalPeriod("trimestre", "2026-11-21")).toEqual({ desde: "2026-10-01", hasta: "2026-12-31" });
    expect(evalPeriod("mes_anterior", "2026-11-21")).toEqual({ desde: "2026-10-01", hasta: "2026-10-31" });
    expect(evalPeriod("mes_anterior", "2026-01-05")).toEqual({ desde: "2025-12-01", hasta: "2025-12-31" });
    expect(evalPeriod("12m", "2026-11-21")).toEqual({ desde: "2025-12-01", hasta: "2026-11-30" });
  });
  it("acepta «hasta hoy» y «hasta fin de año» como el mismo año en curso", () => {
    const year = { desde: "2026-01-01", hasta: "2026-12-31" };
    expect(samePeriod({ desde: "2026-01-01", hasta: "2026-11-21" }, year, "2026-11-21")).toBe(true);
    expect(samePeriod({ desde: "2026-01-01", hasta: "2026-12-31" }, year, "2026-11-21")).toBe(true);
    expect(samePeriod({ desde: "2026-01-01", hasta: "2026-10-31" }, year, "2026-11-21")).toBe(false);
    expect(samePeriod({ desde: "2025-01-01", hasta: "2025-12-31" }, year, "2026-11-21")).toBe(false);
    expect(samePeriod(undefined, year, "2026-11-21")).toBe(false);
  });
});
