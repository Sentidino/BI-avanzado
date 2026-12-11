import { afterEach, describe, expect, it, vi } from "vitest";

// La petición: cada prueba decide qué cookie trae, y se anota cuándo se lee.
const request = vi.hoisted(() => ({ empresa: undefined as string | undefined, reads: 0 }));
vi.mock("next/headers", () => ({
  cookies: async () => {
    request.reads += 1;
    return { get: (name: string) => (name === "empresa" && request.empresa !== undefined ? { name, value: request.empresa } : undefined) };
  },
}));

// El motor: responde cuando la prueba quiere, para ver qué se hace mientras se le espera.
const engine = vi.hoisted(() => ({ respond: (() => undefined) as (companies: unknown) => void }));
vi.mock("@/lib/engine", () => ({
  EngineError: class EngineError extends Error {},
  engineFetch: () => new Promise((resolve) => (engine.respond = resolve)),
}));

import { companyChoice, selectedCompany } from "./company";

const TENANT = "11111111-1111-1111-1111-111111111111";
const COMPANIES = [
  { id: 1, nombre: "Empresa Demo", moneda: "EUR" },
  { id: 2, nombre: "Filial Norte", moneda: "EUR" },
];

afterEach(() => {
  request.empresa = undefined;
  request.reads = 0;
});

describe("empresa seleccionada", () => {
  it("lee la cookie sin esperar al motor: si la conexión se cierra mientras tanto, ya no se podría", async () => {
    const pending = companyChoice(TENANT);
    // El motor todavía no ha contestado y la cookie ya está pedida.
    expect(request.reads).toBe(1);
    engine.respond(COMPANIES);
    await expect(pending).resolves.toMatchObject({ selected: 1 });
    expect(request.reads).toBe(1);
  });

  it("aplica la misma empresa que antes: la de la cookie, la principal si no hay o todas si se pidió", async () => {
    const choose = async (stored: string | undefined) => {
      request.empresa = stored;
      const pending = selectedCompany(TENANT);
      engine.respond(COMPANIES);
      return pending;
    };
    expect(await choose("2")).toBe(2);
    expect(await choose(undefined)).toBe(1);
    expect(await choose("99")).toBe(1);
    expect(await choose("todas")).toBeNull();
  });
});
