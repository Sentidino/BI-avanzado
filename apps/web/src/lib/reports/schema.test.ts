import { describe, expect, it } from "vitest";

import { DEFAULT_REPORTS, defaultReport } from "./defaults";
import { referencedMetrics, reportIssues, reportSchema } from "./schema";

const clientesUses = () => referencedMetrics(defaultReport("clientes") as NonNullable<ReturnType<typeof defaultReport>>);

const minimal = {
  esquema: 1,
  slug: "margen-por-comercial",
  titulo: "Margen por comercial",
  elementos: [
    { id: "indicadores", tipo: "kpi", pos: { x: 0, y: 0, w: 12, h: 2 }, grupos: [{ metricas: ["importe_pedidos"] }] },
    {
      id: "comerciales",
      tipo: "grafica",
      forma: "barras",
      pos: { x: 0, y: 2, w: 6, h: 3 },
      titulo: "Margen por comercial",
      metrica: "margen_pedidos",
      dimension: "comercial",
    },
  ],
};

describe("esquema de informe", () => {
  it("los seis informes de partida cumplen el esquema", () => {
    expect(DEFAULT_REPORTS.map((report) => report.slug)).toEqual(["resumen", "resultados", "tesoreria", "clientes", "ventas", "compras"]);
    for (const report of DEFAULT_REPORTS) {
      // Exportar e importar no cambia nada: lo guardado vuelve a validar igual.
      expect(reportSchema.parse(JSON.parse(JSON.stringify(report)))).toEqual(report);
    }
  });

  it("un informe mínimo se completa con los valores por defecto", () => {
    const report = reportSchema.parse(minimal);
    expect(report.filtros).toEqual({ periodo: "anio", detalle_fijo: false, dependencias: {} });
    expect(report.acceso).toBe("lector");
    const bars = report.elementos[1];
    expect(bars).toMatchObject({ limite: 10, limpia: [], aplica: [], columna: "Concepto", total: "Sobre lo mostrado" });
  });

  it("rechaza campos desconocidos, para que un error de escritura no pase en silencio", () => {
    const result = reportSchema.safeParse({ ...minimal, elementos: [{ ...minimal.elementos[0], metricass: ["x"] }] });
    expect(result.success).toBe(false);
  });

  it("rechaza identificadores repetidos y elementos que se salen de la rejilla", () => {
    const repeated = reportSchema.safeParse({ ...minimal, elementos: [minimal.elementos[0], minimal.elementos[0]] });
    expect(repeated.success).toBe(false);
    if (!repeated.success) expect(reportIssues(repeated.error).join(" ")).toContain("repetido");
    const outside = reportSchema.safeParse({
      ...minimal,
      elementos: [{ ...minimal.elementos[0], pos: { x: 8, y: 0, w: 6, h: 1 } }],
    });
    expect(outside.success).toBe(false);
  });

  it("no admite SQL, rutas externas ni identificadores raros", () => {
    const bad = (patch: Record<string, unknown>) =>
      reportSchema.safeParse({ ...minimal, elementos: [{ ...minimal.elementos[1], ...patch }] }).success;
    expect(bad({ metrica: "ingresos; DROP TABLE users" })).toBe(false);
    expect(bad({ dimension: "cliente OR 1=1" })).toBe(false);
    expect(bad({ destino: "https://ejemplo.com" })).toBe(false);
    expect(bad({ destino: "javascript:alert(1)" })).toBe(false);
    expect(bad({ destino: "/clientes" })).toBe(true);
    expect(reportSchema.safeParse({ ...minimal, slug: "Mi Informe" }).success).toBe(false);
  });

  it("una gráfica de barras pide una métrica o la de la partida, no las dos ni ninguna", () => {
    const bars = minimal.elementos[1];
    const parse = (patch: Record<string, unknown>) => reportSchema.safeParse({ ...minimal, elementos: [{ ...bars, ...patch }] }).success;
    expect(parse({ metrica: undefined })).toBe(false);
    expect(parse({ metrica_de_partida: true })).toBe(false);
    expect(parse({ metrica: undefined, metrica_de_partida: true })).toBe(true);
  });

  it("lista las métricas y dimensiones que hay que comprobar contra el catálogo", () => {
    const used = referencedMetrics(reportSchema.parse(minimal));
    expect(used).toEqual([
      { metric: "importe_pedidos", element: "indicadores", applies: [] },
      { metric: "margen_pedidos", dimension: "comercial", element: "comerciales", applies: [] },
    ]);
    // «cliente:contacto» acaba filtrando por contacto: es lo que tiene que admitir la métrica.
    const collection = clientesUses().find((use) => use.metric === "periodo_medio_cobro");
    expect(collection?.applies).toEqual(["contacto"]);
    const clientes = defaultReport("clientes");
    expect(clientes && referencedMetrics(clientes).some((use) => use.dimension === "antiguedad")).toBe(true);
  });
});

describe("vista alternativa de una gráfica de barras", () => {
  it("los informes de partida de Ventas y Compras traen el selector por producto", () => {
    for (const [slug, id] of [["ventas", "categorias"], ["compras", "que-se-compra"]] as const) {
      const report = reportSchema.parse(DEFAULT_REPORTS.find((item) => item.slug === slug));
      const element = report.elementos.find((item) => item.id === id);
      expect(element?.tipo === "grafica" && element.forma === "barras" && element.alternativa?.dimension).toBe("producto");
    }
  });
  it("la dimensión alternativa cuenta como métrica usada, para validarla contra el catálogo", () => {
    const report = reportSchema.parse(DEFAULT_REPORTS.find((item) => item.slug === "compras"));
    const used = referencedMetrics(report).filter((item) => item.metric === "importe_pedidos_compra").map((item) => item.dimension);
    expect(used).toEqual(["categoria", "producto"]);
  });
});
