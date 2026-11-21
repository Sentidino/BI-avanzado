import { describe, expect, it } from "vitest";

import { formatDateTime, formatInteger } from "./format";

describe("formato es-ES", () => {
  it("usa punto de millar también en números de cuatro cifras", () => {
    expect(formatInteger(1234)).toBe("1.234");
    expect(formatInteger(1234567)).toBe("1.234.567");
  });

  it("muestra la fecha en hora peninsular", () => {
    expect(formatDateTime("2026-11-20T20:00:00+00:00")).toBe("20 nov 2026, 21:00:00");
  });
});

describe("formato de informes", () => {
  it("importes en euros con el signo menos tipográfico", async () => {
    const f = await import("./format");
    expect(f.formatEuros("1234.5")).toBe("1.235 €");
    expect(f.formatEuros("-3926.21")).toBe("−3.926 €");
    expect(f.formatEurosExact("1234.5")).toBe("1.234,50 €");
    expect(f.formatEurosCompact(45800)).toBe("45,8 k€");
    expect(f.formatEurosCompact(-1250000)).toBe("−1,3 M€");
    expect(f.formatEurosCompact(950)).toBe("950 €");
  });
  it("unidades y fechas", async () => {
    const f = await import("./format");
    expect(f.formatPercent("70.2927")).toBe("70,3 %");
    expect(f.formatDays("86.6")).toBe("87 días");
    expect(f.formatMonthShort("2026-02-01")).toBe("feb");
    expect(f.formatMonthYearShort("2026-09-01")).toBe("sept 26");
    expect(f.formatValue(null, "moneda")).toBe("—");
    expect(f.formatValue("2027-01-01", "mes")).toBe("enero de 2027");
    expect(f.formatValue("9.68", "meses")).toBe("9,7 meses");
  });
});
