import { describe, expect, it } from "vitest";

import { belowMargin, indexState, marginBridge, odooStatusLabel, progressMeasures, todayIndex, worstSeverity } from "@/lib/project-view";

describe("project-view", () => {
  it("la peor gravedad manda y una lista vacía no tiene ninguna", () => {
    expect(worstSeverity(["info", "aviso"])).toBe("aviso");
    expect(worstSeverity(["info", "critica", "aviso"])).toBe("critica");
    expect(worstSeverity([])).toBeNull();
  });

  it("sin margen medible no se juzga el margen", () => {
    expect(belowMargin(null, "15.00")).toBeNull();
    expect(belowMargin("14.99", "15.00")).toBe(true);
    expect(belowMargin("15.00", "15.00")).toBe(false);
  });

  it("los índices por debajo de 1 son peores de lo previsto", () => {
    expect(indexState("0.268")).toBe("mal");
    expect(indexState("1.000")).toBe("bien");
    expect(indexState(null)).toBeNull();
  });

  it("marca el mes en curso solo si está en la curva", () => {
    expect(todayIndex(["2026-01", "2026-02"], "2026-02")).toBe(1);
    expect(todayIndex(["2026-01", "2026-02"], "2026-11")).toBeNull();
  });

  it("el puente de margen omite lo que no se puede calcular", () => {
    expect(marginBridge({ teorico: "8000.00", real_hoy: "6720.00", previsto_al_cierre: null }).map((step) => step.kind)).toEqual(["teorico", "real"]);
    expect(marginBridge({ teorico: null, real_hoy: null, previsto_al_cierre: null })).toEqual([]);
  });

  it("las medidas de avance no inventan ceros y marcan la de referencia", () => {
    const measures = progressMeasures({ referencia_base: "tareas", por_tareas_pct: "40.00", por_horas_pct: "65.00", por_hitos_pct: null, declarado: null });
    expect(measures).toEqual([
      { label: "Por tareas", value: 40, reference: true },
      { label: "Por horas", value: 65, reference: false },
    ]);
    expect(progressMeasures({ referencia_base: null, por_tareas_pct: null, por_horas_pct: null, por_hitos_pct: null, declarado: { avance_pct: 0 } })).toEqual([{ label: "Declarado en Odoo", value: 0, reference: false }]);
  });

  it("traduce el estado de Odoo", () => {
    expect(odooStatusLabel("at_risk")).toBe("En riesgo");
    expect(odooStatusLabel(null)).toBe("Sin estado");
  });
});
