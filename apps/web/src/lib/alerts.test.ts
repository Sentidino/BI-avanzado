import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ query: vi.fn() }));
vi.mock("@/lib/forecasts", () => ({ getForecasts: vi.fn() }));
vi.mock("@/lib/metrics", () => ({ queryMetrics: vi.fn() }));

import { compareDecimals, isTriggered } from "./alerts";

describe("avisos por umbral", () => {
  it("compara importes como decimales exactos, sin coma flotante", () => {
    expect(compareDecimals("20000", "20000.00")).toBe(0);
    expect(compareDecimals("19999.99", "20000")).toBe(-1);
    expect(compareDecimals("0.1", "0.09")).toBe(1);
    expect(compareDecimals("-5", "3")).toBe(-1);
    expect(compareDecimals("-5.50", "-5.5")).toBe(0);
    expect(compareDecimals("-0.01", "0")).toBe(-1);
    // Importes que una coma flotante no distingue.
    expect(compareDecimals("9007199254740993.01", "9007199254740993.02")).toBe(-1);
    expect(compareDecimals("0.1000000001", "0.1")).toBe(1);
  });

  it("salta por debajo o por encima del umbral, nunca en el umbral exacto", () => {
    const below = { condicion: "menor" as const, umbral: "20000.00" };
    expect(isTriggered("19999.99", below)).toBe(true);
    expect(isTriggered("20000", below)).toBe(false);
    expect(isTriggered("-300", below)).toBe(true);
    const above = { condicion: "mayor" as const, umbral: "60" };
    expect(isTriggered("60.5", above)).toBe(true);
    expect(isTriggered("60", above)).toBe(false);
  });

  it("sin dato no salta: no se inventa un cero", () => {
    expect(isTriggered(null, { condicion: "menor", umbral: "100" })).toBe(false);
  });
});
