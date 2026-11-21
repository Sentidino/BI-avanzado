import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scope", () => ({
  currentScope: async () => ({ comercial: null }),
  scopedFilters: (_scope: unknown, _metrics: unknown, filters: unknown) => filters,
  restricted: () => new Error("restringido"),
  RESTRICTED_MESSAGE: "restringido",
}));

import { queryMetrics } from "./metrics";

const TENANT = "11111111-1111-1111-1111-111111111111";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stub(body: unknown) {
  vi.stubEnv("ENGINE_URL", "https://motor.example.com");
  vi.stubEnv("ENGINE_SHARED_SECRET", "secreto");
  const fetchMock = vi.fn(async () => Response.json(body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const metadatos = {
  metricas: {
    ebitda: { nombre: "EBITDA", unidad: "moneda", sentido: "sube_bueno", formula: "…", foto_actual: false },
  },
  dimensiones: {},
  periodo: { desde: "2026-01-01", hasta: "2026-01-31" },
  comparacion: null,
  periodo_comparacion: null,
  granularidad: null,
  ultima_sincronizacion: null,
  fiable: true,
  truncado: false,
  consultas: ["SELECT …"],
};

describe("consulta de métricas", () => {
  it("envía la petición al motor y conserva los importes como texto", async () => {
    const fetchMock = stub({
      filas: [{ periodo: null, dimensiones: {}, valores: { ebitda: "580.10" } }],
      metadatos,
    });
    const result = await queryMetrics(TENANT, {
      metricas: ["ebitda"],
      periodo: { desde: "2026-01-01", hasta: "2026-01-31" },
    });
    // El importe no se convierte a número: llega tal cual hasta el momento de dibujarlo.
    expect(result.filas[0]?.valores.ebitda).toBe("580.10");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://motor.example.com/query");
    expect(JSON.parse(String(init.body)).metricas).toEqual(["ebitda"]);
  });

  it("rechaza una respuesta donde un importe llega como número", async () => {
    stub({ filas: [{ periodo: null, dimensiones: {}, valores: { ebitda: 580.1 } }], metadatos });
    await expect(
      queryMetrics(TENANT, { metricas: ["ebitda"], periodo: { desde: "2026-01-01", hasta: "2026-01-31" } }),
    ).rejects.toMatchObject({ kind: "invalid" });
  });
});
