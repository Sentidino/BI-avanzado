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
