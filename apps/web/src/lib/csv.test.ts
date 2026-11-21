import { describe, expect, it } from "vitest";

import { csvAmount, toCsv } from "./csv";

describe("toCsv", () => {
  it("usa punto y coma, BOM y comillas donde hacen falta", () => {
    const csv = toCsv(["Fecha", "Concepto", "Importe"], [["2026-01-15", 'Factura "A"; enero', "1210,5"], ["2026-01-16", null, "-121"]]);
    expect(csv).toBe('﻿Fecha;Concepto;Importe\r\n2026-01-15;"Factura ""A""; enero";1210,5\r\n2026-01-16;;-121\r\n');
  });
  it("neutraliza las fórmulas, pero no los importes negativos", () => {
    const csv = toCsv(["a"], [["=HYPERLINK(\"http://x\")"], ["+34 600"], ["@cmd"], ["-121,5"], ["-nota"]]);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'+34 600");
    expect(csv).toContain("'@cmd");
    expect(csv).toContain("\r\n-121,5\r\n");
    expect(csv).toContain("'-nota");
  });
  it("importes con coma decimal", () => {
    expect(csvAmount("1234.5")).toBe("1234,5");
    expect(csvAmount("-80")).toBe("-80");
  });
});
