import { describe, expect, it } from "vitest";

import { labEnabled } from "@/lib/bi-plus-lab";
import { CONTROL_STATE_LABELS, CONTROL_STATES, DATA_NEED_LABELS, DATA_NEEDS } from "@/lib/bi-plus-labels";

describe("laboratorio de Sentidiño BI+", () => {
  it("nunca existe en producción, aunque se active por error", () => {
    expect(labEnabled({ BI_PLUS_LAB: "1", VERCEL_ENV: "production" })).toBe(false);
  });

  it("fuera de producción solo con el interruptor explícito", () => {
    expect(labEnabled({})).toBe(false);
    expect(labEnabled({ VERCEL_ENV: "preview" })).toBe(false);
    expect(labEnabled({ BI_PLUS_LAB: "true", VERCEL_ENV: "preview" })).toBe(false);
    expect(labEnabled({ BI_PLUS_LAB: "1", VERCEL_ENV: "preview" })).toBe(true);
    expect(labEnabled({ BI_PLUS_LAB: "1" })).toBe(true);
  });
});

describe("vocabulario de Sentidiño BI+", () => {
  it("cada estado y cada necesidad de datos tiene su texto", () => {
    for (const state of CONTROL_STATES) expect(CONTROL_STATE_LABELS[state]).toBeTruthy();
    for (const need of DATA_NEEDS) expect(DATA_NEED_LABELS[need]).toBeTruthy();
  });

  it("un control sin ejecutar no se confunde con uno conforme", () => {
    expect(CONTROL_STATE_LABELS.no_disponible).not.toBe(CONTROL_STATE_LABELS.conforme);
    expect(CONTROL_STATE_LABELS.no_disponible).toBe("No disponible todavía");
  });
});
