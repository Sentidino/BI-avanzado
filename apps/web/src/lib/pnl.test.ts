import { describe, expect, it } from "vitest";

import { magnitude, negate, pnlSteps } from "./pnl";

describe("pnl", () => {
  it("cambia el signo sin perder decimales", () => {
    expect(negate("1338.19")).toBe("-1338.19");
    expect(negate("-0.01")).toBe("0.01");
    expect(negate("0")).toBe("0");
    expect(negate("0.00")).toBe("0");
    expect(magnitude("-23450.43")).toBe("23450.43");
  });
  it("ordena la cascada, resta los gastos y omite los pasos a cero", () => {
    const steps = pnlSteps({
      ingresos: "58590.23", coste_ventas: "1338.19", margen_bruto: "57252.04", otros_ingresos: "0",
      gastos_personal: "23450.43", otros_gastos_explotacion: "42325.65", ebitda: "-8524.04",
      amortizaciones: "0", resultado_explotacion: "-8524.04", resultado_financiero: "0",
      otros_resultados: null, impuesto_beneficios: "0", resultado_neto: "-8524.04",
    }); // prettier-ignore
    expect(steps.map((s) => [s.id, s.tipo, s.valor])).toEqual([
      ["ingresos", "inicio", "58590.23"],
      ["coste_ventas", "paso", "-1338.19"],
      ["margen_bruto", "subtotal", "57252.04"],
      ["gastos_personal", "paso", "-23450.43"],
      ["otros_gastos_explotacion", "paso", "-42325.65"],
      ["ebitda", "subtotal", "-8524.04"],
      ["resultado_explotacion", "subtotal", "-8524.04"],
      ["resultado_neto", "total", "-8524.04"],
    ]);
    expect(steps.find((s) => s.id === "gastos_personal")?.linea).toBe("personal");
  });
});
