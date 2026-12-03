import { describe, expect, it } from "vitest";

import { parseSubscriptionPeriod, subscriptionRange } from "./subscriptions-period";

describe("periodo de suscripciones e instalaciones", () => {
  it("por defecto, el mes pasado completo (también en enero)", () => {
    expect(parseSubscriptionPeriod({}, "2026-12-03")).toEqual({ preset: "mes_pasado", range: { desde: "2026-11-01", hasta: "2026-11-30" } });
    expect(subscriptionRange("mes_pasado", "2026-01-15")).toEqual({ desde: "2025-12-01", hasta: "2025-12-31" });
    expect(subscriptionRange("mes_pasado", "2024-03-01")).toEqual({ desde: "2024-02-01", hasta: "2024-02-29" });
  });

  it("los demás periodos y un rango a medida", () => {
    expect(parseSubscriptionPeriod({ periodo: "anio" }, "2026-12-03").range).toEqual({ desde: "2026-01-01", hasta: "2026-12-31" });
    expect(parseSubscriptionPeriod({ desde: "2026-03-01", hasta: "2026-03-31" }, "2026-12-03")).toEqual({ preset: "personalizado", range: { desde: "2026-03-01", hasta: "2026-03-31" } });
  });

  it("lo que no vale vuelve al mes pasado: fechas al revés, inventadas o más de tres años", () => {
    for (const raw of [{ desde: "2026-03-31", hasta: "2026-03-01" }, { desde: "2026-02-30", hasta: "2026-03-01" }, { desde: "2020-01-01", hasta: "2026-01-01" }, { periodo: "siempre" }]) {
      expect(parseSubscriptionPeriod(raw, "2026-12-03").preset).toBe("mes_pasado");
    }
  });
});
