import { afterEach, describe, expect, it, vi } from "vitest";

import { formatAmount, formatDuration, formatMonth } from "./format";
import { runSyncStep, SYNC_BUDGET_SECONDS } from "./sync";

const TENANT = "11111111-1111-1111-1111-111111111111";

const status = {
  has_connection: true,
  running: true,
  reliable: true,
  last_success_at: null,
  interval_hours: 24,
  due: true,
  current: null,
  models: [],
  runs: [],
  reconciliation: { checked_periods: 0, failed_periods: 0, checked_at: null, mismatches: [] },
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("tramo de sincronización", () => {
  it("pide al motor un tiempo de trabajo acotado", async () => {
    vi.stubEnv("ENGINE_URL", "https://motor.example.com");
    vi.stubEnv("ENGINE_SHARED_SECRET", "secreto");
    const fetchMock = vi.fn(async () =>
      Response.json({ ok: true, done: false, busy: false, skipped: false, error: null, status }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await runSyncStep(TENANT, { trigger: "programada", onlyIfDue: true });
    expect(result.done).toBe(false);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://motor.example.com/sync/run");
    expect(JSON.parse(String(init.body))).toEqual({
      trigger: "programada",
      budget_seconds: SYNC_BUDGET_SECONDS,
      only_if_due: true,
    });
    // Debe caber con margen en una función de Vercel.
    expect(SYNC_BUDGET_SECONDS).toBeLessThan(55);
  });
});

describe("formatos de la pantalla de datos", () => {
  it("importes en es-ES a partir de texto decimal", () => {
    expect(formatAmount("1234567.5")).toBe("1.234.567,50");
    expect(formatAmount("0")).toBe("0,00");
  });

  it("mes y duración", () => {
    expect(formatMonth("2026-02-01")).toBe("febrero de 2026");
    expect(formatDuration(42.4)).toBe("42 s");
    expect(formatDuration(185)).toBe("3 min 5 s");
    expect(formatDuration(4320)).toBe("1 h 12 min");
  });
});
