import { describe, expect, it } from "vitest";

import { parsePeriod, presetRange, todayInMadrid } from "./periods";

describe("presetRange", () => {
  it("calcula mes, trimestre y año", () => {
    expect(presetRange("mes", "2026-02-10")).toEqual({ desde: "2026-02-01", hasta: "2026-02-28" });
    expect(presetRange("mes", "2028-02-10").hasta).toBe("2028-02-29");
    expect(presetRange("trimestre", "2026-11-21")).toEqual({ desde: "2026-10-01", hasta: "2026-12-31" });
    expect(presetRange("trimestre", "2026-03-31")).toEqual({ desde: "2026-01-01", hasta: "2026-03-31" });
    expect(presetRange("anio", "2026-11-21")).toEqual({ desde: "2026-01-01", hasta: "2026-12-31" });
  });

  it("los últimos doce meses cruzan el cambio de año", () => {
    expect(presetRange("12m", "2026-11-21")).toEqual({ desde: "2025-12-01", hasta: "2026-11-30" });
    expect(presetRange("12m", "2026-12-05")).toEqual({ desde: "2026-01-01", hasta: "2026-12-31" });
    expect(presetRange("12m", "2026-01-15")).toEqual({ desde: "2025-02-01", hasta: "2026-01-31" });
  });
});

describe("parsePeriod", () => {
  const today = "2026-11-21";
  it("usa el año en curso por defecto y ante valores inválidos", () => {
    expect(parsePeriod({}, today).preset).toBe("anio");
    expect(parsePeriod({ periodo: "x'; DROP" }, today).preset).toBe("anio");
    expect(parsePeriod({ desde: "2026-02-30", hasta: "2026-03-01" }, today).preset).toBe("anio");
    expect(parsePeriod({ desde: "2026-05-01", hasta: "2026-01-01" }, today).preset).toBe("anio");
  });
  it("acepta un rango personalizado", () => {
    expect(parsePeriod({ desde: "2026-01-01", hasta: "2026-03-31" }, today)).toEqual({
      preset: "personalizado",
      range: { desde: "2026-01-01", hasta: "2026-03-31" },
    });
  });
});

describe("todayInMadrid", () => {
  it("usa la fecha de Madrid, no la UTC", () => {
    expect(todayInMadrid(new Date("2026-06-30T22:30:00Z"))).toBe("2026-07-01");
  });
});
