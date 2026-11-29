import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/scope", () => ({
  currentScope: async () => ({ comercial: null }),
  currentModules: async () => ["finanzas", "crm"],
  requireModuleData: async () => undefined,
  scopedFilters: (_scope: unknown, _metrics: unknown, filters: unknown) => filters,
  restricted: () => new Error("restringido"),
  RESTRICTED_MESSAGE: "restringido",
}));

// Empresa seleccionada en la cabecera; cada prueba decide cuál.
const company = vi.hoisted(() => ({ selected: null as number | null }));
vi.mock("@/lib/company", () => ({ selectedCompany: async () => company.selected }));

import { queryMetrics } from "./metrics";

const TENANT = "11111111-1111-1111-1111-111111111111";

afterEach(() => {
  company.selected = null;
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

describe("módulos", () => {
  it("quien no ve Finanzas no recibe cifras contables y el motor ni se entera", async () => {
    vi.resetModules();
    vi.doMock("@/lib/scope", () => ({
      currentScope: async () => ({ comercial: null }),
      currentModules: async () => ["crm"],
      requireModuleData: async () => undefined,
      scopedFilters: (_scope: unknown, _metrics: unknown, filters: unknown) => filters,
    }));
    const { queryMetrics: guarded } = await import("./metrics");
    const fetchMock = stub({
      metricas: [
        { id: "ebitda", filtros: [], foto_actual: false, categoria: "resultados" },
        { id: "cartera_oportunidades", filtros: [], foto_actual: true, categoria: "comercial" },
      ],
    });
    const periodo = { desde: "2026-01-01", hasta: "2026-01-31" };
    await expect(guarded(TENANT, { metricas: ["ebitda"], periodo })).rejects.toMatchObject({ kind: "restricted" });
    // Solo se ha leído el catálogo; la consulta no ha llegado al motor.
    expect(fetchMock.mock.calls.map((call) => String((call as unknown[])[0]))).toEqual(["https://motor.example.com/catalog"]);
    vi.doUnmock("@/lib/scope");
  });
});

describe("multiempresa", () => {
  const periodo = { desde: "2026-01-01", hasta: "2026-01-31" };
  const answer = { filas: [{ periodo: null, dimensiones: {}, valores: { ebitda: "1.00" } }], metadatos };

  /** El motor contesta al catálogo y a la consulta; se devuelve el cuerpo de la consulta enviada. */
  function engine(filtros: string[]) {
    vi.stubEnv("ENGINE_URL", "https://motor.example.com");
    vi.stubEnv("ENGINE_SHARED_SECRET", "secreto");
    const fetchMock = vi.fn(async (url: string) => Response.json(url.endsWith("/catalog") ? { metricas: [{ id: "ebitda", filtros, foto_actual: false, categoria: "resultados" }] } : answer));
    vi.stubGlobal("fetch", fetchMock);
    return () => {
      const call = fetchMock.mock.calls.find((item) => String(item[0]).endsWith("/query")) as unknown as [string, RequestInit] | undefined;
      return call ? JSON.parse(String(call[1].body)) : null;
    };
  }

  it("con una empresa seleccionada, toda consulta va filtrada por ella", async () => {
    company.selected = 2;
    const sent = engine(["empresa", "cuenta"]);
    await queryMetrics(TENANT, { metricas: ["ebitda"], periodo, filtros: { cuenta: [640] } });
    expect(sent().filtros).toEqual({ cuenta: [640], empresa: [2] });
  });

  it("la empresa seleccionada manda sobre la que pida la consulta (tampoco el asistente mezcla)", async () => {
    company.selected = 2;
    const sent = engine(["empresa"]);
    await queryMetrics(TENANT, { metricas: ["ebitda"], periodo, filtros: { empresa: [1, 3] } });
    expect(sent().filtros).toEqual({ empresa: [2] });
  });

  it("una cifra que no se puede limitar a una empresa no se enseña como si fuera suya", async () => {
    company.selected = 2;
    const sent = engine(["cuenta"]);
    await expect(queryMetrics(TENANT, { metricas: ["ebitda"], periodo })).rejects.toMatchObject({ kind: "restricted" });
    expect(sent()).toBeNull();
  });

  it("sin empresa seleccionada (una sola, o «todas» a propósito) no se añade nada", async () => {
    const sent = engine(["empresa"]);
    await queryMetrics(TENANT, { metricas: ["ebitda"], periodo });
    expect(sent().filtros).toBeUndefined();
  });
});
