import { afterEach, describe, expect, it, vi } from "vitest";

import { engineFetch, EngineError, failureCause, getEngineStatus, loggable, resolveEngineUrl } from "./engine";

describe("resolveEngineUrl", () => {
  it("usa la URL tal cual y quita la barra final", () => {
    expect(resolveEngineUrl("https://motor.example.com/", undefined)).toBe(
      "https://motor.example.com",
    );
  });

  it("añade https si falta el protocolo", () => {
    expect(resolveEngineUrl("motor.example.com", undefined)).toBe("https://motor.example.com");
  });

  it("sustituye {branch} por la rama normalizada como hace Vercel", () => {
    expect(
      resolveEngineUrl("https://motor-git-{branch}-equipo.vercel.app", "Fase-2/Conexión_Odoo"),
    ).toBe("https://motor-git-fase-2-conexi-n-odoo-equipo.vercel.app");
  });

  it("falla con un mensaje claro si falta la variable o la rama", () => {
    expect(() => resolveEngineUrl(undefined, "main")).toThrow(/ENGINE_URL/);
    expect(() => resolveEngineUrl("https://m-git-{branch}.vercel.app", undefined)).toThrow(
      /rama/,
    );
  });
});

describe("getEngineStatus", () => {
  const status = {
    version: "0.1.0",
    time: "2026-11-20T20:00:00.123456+00:00",
    database: {
      connected: true,
      latency_ms: 12,
      server_version: "16.4",
      migration: "0001",
      error: null,
    },
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup(response: Response | Error) {
    vi.stubEnv("ENGINE_URL", "https://motor.example.com");
    vi.stubEnv("ENGINE_SHARED_SECRET", "secreto");
    const fetchMock = vi.fn(async () => {
      if (response instanceof Error) throw response;
      return response;
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("llama a /status con la cabecera X-Engine-Secret y sin caché", async () => {
    const fetchMock = setup(Response.json(status));
    await expect(getEngineStatus()).resolves.toEqual(status);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://motor.example.com/status");
    expect(new Headers(init.headers).get("X-Engine-Secret")).toBe("secreto");
    expect(init.cache).toBe("no-store");
  });

  it.each([
    ["unauthorized", new Response("{}", { status: 401 })],
    ["unreachable", new Response("{}", { status: 500 })],
    ["unreachable", new TypeError("fetch failed")],
    ["invalid", new Response("<html>", { status: 200 })],
    ["invalid", Response.json({ version: 1 })],
  ] as const)("clasifica el fallo como %s", async (kind, response) => {
    setup(response);
    await expect(getEngineStatus()).rejects.toMatchObject({ name: "EngineError", kind });
  });

  it("repite una vez una lectura que pierde la conexión", async () => {
    const reset = new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    vi.stubEnv("ENGINE_URL", "https://motor.example.com");
    vi.stubEnv("ENGINE_SHARED_SECRET", "secreto");
    const fetchMock = vi.fn().mockRejectedValueOnce(reset).mockResolvedValueOnce(Response.json(status));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(getEngineStatus()).resolves.toEqual(status);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(failureCause(reset)).toBe("ECONNRESET");
  });

  it("no repite una lectura cuyo tiempo se agota ni una escritura", async () => {
    const timeout = new DOMException("tiempo agotado", "TimeoutError");
    const fetchMock = setup(timeout);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getEngineStatus()).rejects.toMatchObject({ kind: "unreachable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockClear();
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(engineFetch("/sync/run", { method: "POST" })).rejects.toMatchObject({ kind: "unreachable" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("deja pasar la cancelación de un prerenderizado sin convertirla en un fallo del motor", async () => {
    const hanging = Object.assign(new Error("During prerendering, fetch() rejects when the prerender is complete."), {
      digest: "HANGING_PROMISE_REJECTION",
    });
    const fetchMock = setup(hanging);
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getEngineStatus()).rejects.toBe(hanging);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it("no llama al motor si falta el secreto", async () => {
    const fetchMock = setup(Response.json(status));
    vi.stubEnv("ENGINE_SHARED_SECRET", "");
    await expect(getEngineStatus()).rejects.toBeInstanceOf(EngineError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("los registros de fallo no llevan la búsqueda del usuario (NIF, nombre o correo)", async () => {
    const fetchMock = setup(new TypeError("fetch failed"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnLog = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(engineFetch("/clientes/buscar?q=B12345678&limite=10", { tenantId: "t" })).rejects.toMatchObject({ kind: "unreachable" });
    expect(fetchMock).toHaveBeenCalled();
    const logged = [...errorLog.mock.calls, ...warnLog.mock.calls].flat().join(" ");
    expect(logged).toContain("/clientes/buscar");
    expect(logged).not.toContain("B12345678");
    expect(loggable("/clientes/buscar?q=Ana")).toBe("/clientes/buscar");
  });

  it("traslada el motivo del motor cuando rechaza la petición (400 y 403 incluidos)", async () => {
    for (const status of [400, 403]) {
      setup(Response.json({ detail: "Este plan es de otra persona: puedes verlo, pero no cambiarlo." }, { status }));
      await expect(engineFetch("/simulador/planes/1", { method: "PUT", body: {}, tenantId: "t" })).rejects.toMatchObject({
        kind: "rejected",
        message: "Este plan es de otra persona: puedes verlo, pero no cambiarlo.",
      });
    }
  });
});
