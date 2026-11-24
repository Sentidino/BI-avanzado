import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ query: vi.fn() }));

import { consume, evaluate, limitKey, LIMITS } from "@/lib/rate-limit";

describe("límite de peticiones", () => {
  it("la clave es un hash que no contiene el sujeto y no distingue mayúsculas", () => {
    const key = limitKey(LIMITS.loginEmail, "Ana@Ejemplo.es");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain("ana");
    expect(key).toBe(limitKey(LIMITS.loginEmail, "ana@ejemplo.es"));
    expect(key).not.toBe(limitKey(LIMITS.loginIp, "ana@ejemplo.es"));
  });

  it("deja pasar hasta el máximo y después dice cuánto esperar", () => {
    const limit = { name: "x", max: 3, windowSeconds: 60 };
    expect(evaluate(limit, 3, 10)).toEqual({ ok: true, remaining: 0, retryAfterSeconds: 0 });
    expect(evaluate(limit, 4, 10)).toEqual({ ok: false, remaining: 0, retryAfterSeconds: 50 });
    expect(evaluate(limit, 9, 59.9).retryAfterSeconds).toBe(1);
  });

  it("cuenta en la base de datos con parámetros y corta al pasarse", async () => {
    const limit = { name: "x", max: 2, windowSeconds: 60 };
    let hits = 0;
    const run = vi.fn(async () => [{ hits: ++hits, elapsed: "5" }]) as never;
    expect((await consume(limit, "1.2.3.4", run)).ok).toBe(true);
    expect((await consume(limit, "1.2.3.4", run)).ok).toBe(true);
    expect((await consume(limit, "1.2.3.4", run)).ok).toBe(false);
    const [sql, params] = (run as unknown as { mock: { calls: [string, unknown[]][] } }).mock.calls[0]!;
    expect(sql).not.toContain("1.2.3.4");
    expect(params).toEqual([limitKey(limit, "1.2.3.4"), 60]);
  });

  it("sin sujeto conocido no limita ni toca la base de datos", async () => {
    const run = vi.fn() as never;
    expect((await consume(LIMITS.loginIp, null, run)).ok).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });
});
