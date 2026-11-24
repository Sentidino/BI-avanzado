import { describe, expect, it } from "vitest";

import { formatAmountInput, monthsOf, parseAmount } from "@/lib/targets-format";

describe("importes de objetivos", () => {
  it.each([
    ["12.000", "12000.00"],
    ["12000", "12000.00"],
    ["12.000,5", "12000.50"],
    ["1.234.567,89", "1234567.89"],
    [" 30.000 € ", "30000.00"],
    ["0", "0.00"],
  ])("lee %s", (raw, value) => {
    expect(parseAmount(raw)).toEqual({ ok: true, value });
  });

  it("vacío es «sin objetivo», no cero", () => {
    expect(parseAmount("  ")).toEqual({ ok: true, value: null });
  });

  it.each(["12,000.50", "1.2.3", "-500", "12,345", "abc", "12.00"])("rechaza %s", (raw) => {
    expect(parseAmount(raw).ok).toBe(false);
  });

  it("muestra lo guardado en formato español", () => {
    expect(formatAmountInput("12000.00")).toBe("12.000");
    expect(formatAmountInput("1234567.89")).toBe("1.234.567,89");
    expect(formatAmountInput("500.50")).toBe("500,50");
    expect(formatAmountInput(null)).toBe("");
  });

  it("doce meses del año", () => {
    expect(monthsOf(2027)).toHaveLength(12);
    expect(monthsOf(2027)[0]).toBe("2027-01-01");
    expect(monthsOf(2027)[11]).toBe("2027-12-01");
  });
});
