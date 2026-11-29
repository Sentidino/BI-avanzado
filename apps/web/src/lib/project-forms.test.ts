import { describe, expect, it } from "vitest";

import { decimalText, parseBudget, parseThresholds } from "@/lib/project-forms";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe("project-forms", () => {
  it("normaliza decimales con coma o punto y rechaza el resto", () => {
    expect(decimalText("1234,5")).toBe("1234.50");
    expect(decimalText(" 15 ")).toBe("15.00");
    expect(decimalText("1.234,50")).toBeNull();
    expect(decimalText("-3")).toBeNull();
    expect(decimalText("1,234")).toBeNull();
    expect(decimalText("")).toBeNull();
  });

  it("valida los umbrales y sus rangos", () => {
    expect(parseThresholds(form({ margen_minimo_pct: "20", retraso_dias: "10", sobrecoste_pct: "12,5" }))).toEqual({ ok: true, value: { margen_minimo_pct: "20.00", retraso_dias: 10, sobrecoste_pct: "12.50" } });
    expect(parseThresholds(form({ margen_minimo_pct: "101", retraso_dias: "10", sobrecoste_pct: "10" })).ok).toBe(false);
    expect(parseThresholds(form({ margen_minimo_pct: "20", retraso_dias: "400", sobrecoste_pct: "10" })).ok).toBe(false);
    expect(parseThresholds(form({ margen_minimo_pct: "20", retraso_dias: "1,5", sobrecoste_pct: "10" })).ok).toBe(false);
    expect(parseThresholds(form({ margen_minimo_pct: "20", retraso_dias: "7", sobrecoste_pct: "501" })).ok).toBe(false);
  });

  it("un campo vacío del presupuesto vale cero y las horas son opcionales", () => {
    expect(parseBudget(form({ ingresos: "10000", personal: "800,50", compras: "", otros: "", horas: "", motivo: "  " }))).toEqual({ ok: true, value: { ingresos: "10000.00", personal: "800.50", compras: "0.00", otros: "0.00", horas: null, motivo: null } });
    expect(parseBudget(form({ ingresos: "10000", horas: "40", motivo: "Revisión del 1T" }))).toMatchObject({ ok: true, value: { horas: "40.00", motivo: "Revisión del 1T" } });
  });

  it("rechaza importes negativos o mal escritos y dice cuál", () => {
    const bad = parseBudget(form({ ingresos: "10000", personal: "-5" }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message).toContain("coste de personal");
    expect(parseBudget(form({ horas: "abc" })).ok).toBe(false);
    expect(parseBudget(form({ motivo: "x".repeat(501) })).ok).toBe(false);
  });
});
