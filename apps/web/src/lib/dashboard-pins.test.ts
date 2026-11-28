import { describe, expect, it } from "vitest";

import { dashboardReport, effectiveLayout, isPinnable, MAX_PINS, MY_DASHBOARD, parsePinKey, pinKey, resolvePins } from "./dashboard-pins";
import { DEFAULT_REPORTS } from "./reports/defaults";
import { applyLayout, LAYOUT_VERSION } from "./reports/layout";
import { reportSchema, type ReportConfig, type ReportElement } from "./reports/schema";

const report = (slug: string): ReportConfig => reportSchema.parse(DEFAULT_REPORTS.find((item) => item.slug === slug));
const resumen = report("resumen");
const ventas = report("ventas");
const reports = new Map<string, ReportConfig | null>([["resumen", resumen], ["ventas", ventas]]);
const anyone = () => true;
const firstOf = (config: ReportConfig, type: ReportElement["tipo"]) => config.elementos.find((element) => element.tipo === type)!;

describe("claves de los elementos fijados", () => {
  it("se componen y se separan sin pérdida", () => {
    expect(pinKey("resumen", "indicadores")).toBe("resumen:indicadores");
    expect(parsePinKey("resumen:indicadores")).toEqual({ slug: "resumen", id: "indicadores" });
    expect(parsePinKey(pinKey("mi-informe-1", "grafica-2"))).toEqual({ slug: "mi-informe-1", id: "grafica-2" });
  });

  it("lo que llega del navegador y no es una referencia se rechaza", () => {
    for (const bad of ["", ":", "resumen", "resumen:", ":id", "a:b:c", "Resumen:id", "resumen:ID", "res umen:id", "resumen:id; DROP TABLE", "../x:id", 42, null, undefined, { slug: "a" }, `${"a".repeat(81)}:id`, `slug:${"a".repeat(61)}`]) {
      expect(parsePinKey(bad), String(bad)).toBeNull();
    }
  });
});

describe("qué se puede fijar", () => {
  it("tarjetas, gráficas y tablas sí; los bloques de BI+ no", () => {
    expect(isPinnable(firstOf(resumen, "kpi"))).toBe(true);
    expect(isPinnable(firstOf(ventas, "grafica"))).toBe(true);
    const bi = { id: "b", tipo: "bi_plus", bloque: "cobertura", familias: [], limite: 25, solo_abiertos: true, pos: { x: 0, y: 0, w: 12, h: 1 }, aplica: [] } as unknown as ReportElement;
    expect(isPinnable(bi)).toBe(false);
  });

  it("el tope es de 24 por usuario", () => {
    expect(MAX_PINS).toBe(24);
  });
});

describe("resolver lo fijado contra los informes vigentes", () => {
  const kpi = firstOf(resumen, "kpi");
  const chart = firstOf(ventas, "grafica");

  it("conserva el orden de fijado y pone la clave como identificador", () => {
    const { elements, missing } = resolvePins([{ slug: "ventas", id: chart.id }, { slug: "resumen", id: kpi.id }], reports, anyone);
    expect(elements.map((element) => element.id)).toEqual([pinKey("ventas", chart.id), pinKey("resumen", kpi.id)]);
    expect(missing).toEqual([]);
    // Es la configuración vigente del elemento, no una copia con otra forma.
    expect(elements[0]).toMatchObject({ tipo: chart.tipo });
  });

  it("si el informe cambia, el elemento fijado cambia", () => {
    const edited: ReportConfig = { ...resumen, elementos: resumen.elementos.map((element) => (element.id === kpi.id ? { ...element, titulo: "Titular nuevo" } : element)) };
    const { elements } = resolvePins([{ slug: "resumen", id: kpi.id }], new Map([["resumen", edited]]), anyone);
    expect(elements[0]?.titulo).toBe("Titular nuevo");
  });

  it("un informe o un elemento que ya no existe se avisa, no se pinta", () => {
    const pins = [{ slug: "borrado", id: "x" }, { slug: "resumen", id: "no-existe" }, { slug: "resumen", id: kpi.id }];
    const { elements, missing } = resolvePins(pins, new Map([["resumen", resumen], ["borrado", null]]), anyone);
    expect(elements.map((element) => element.id)).toEqual([pinKey("resumen", kpi.id)]);
    expect(missing).toEqual([{ slug: "borrado", id: "x" }, { slug: "resumen", id: "no-existe" }]);
  });

  it("un elemento que dejó de poder fijarse (ahora es un bloque de BI+) se trata como inexistente", () => {
    const bi = { id: kpi.id, tipo: "bi_plus", bloque: "cobertura", familias: [], limite: 25, solo_abiertos: true, pos: kpi.pos, aplica: [] } as unknown as ReportElement;
    const changed: ReportConfig = { ...resumen, elementos: [bi] };
    const { elements, missing } = resolvePins([{ slug: "resumen", id: kpi.id }], new Map([["resumen", changed]]), anyone);
    expect(elements).toEqual([]);
    expect(missing).toHaveLength(1);
  });

  it("los permisos son los de hoy: un informe al que ya no se llega no se pinta ni se lista", () => {
    const restricted: ReportConfig = { ...resumen, acceso: "cliente_admin" };
    const { elements, missing } = resolvePins([{ slug: "resumen", id: kpi.id }, { slug: "ventas", id: chart.id }], new Map([["resumen", restricted], ["ventas", ventas]]), (item) => item.acceso === "lector");
    expect(elements.map((element) => element.id)).toEqual([pinKey("ventas", chart.id)]);
    // No se revela que existe: no sale ni en «ya no existen».
    expect(missing).toEqual([]);
  });

  it("una referencia repetida cuenta una vez", () => {
    const { elements } = resolvePins([{ slug: "resumen", id: kpi.id }, { slug: "resumen", id: kpi.id }], reports, anyone);
    expect(elements).toHaveLength(1);
  });

  it("dos elementos con el mismo identificador en informes distintos no chocan", () => {
    const twin = (slug: string): ReportConfig => ({ ...resumen, slug, elementos: [{ ...kpi, id: "indicadores" }] });
    const { elements } = resolvePins([{ slug: "uno", id: "indicadores" }, { slug: "dos", id: "indicadores" }], new Map([["uno", twin("uno")], ["dos", twin("dos")]]), anyone);
    expect(new Set(elements.map((element) => element.id)).size).toBe(2);
  });
});

describe("la página «Mi dashboard»", () => {
  it("es un informe sintético con los elementos y sin permisos propios", () => {
    const elements = resolvePins([{ slug: "resumen", id: firstOf(resumen, "kpi").id }], reports, anyone).elements;
    const page = dashboardReport(elements);
    expect(page).toMatchObject({ slug: MY_DASHBOARD, titulo: "Mi dashboard", acceso: "lector" });
    expect(page.elementos).toBe(elements);
  });

  it("sin disposición guardada se pinta en el orden de fijado y en flujo", () => {
    const keys = ["b:uno", "a:dos", "c:tres"];
    const layout = effectiveLayout(null, keys);
    expect(layout).toEqual({ version: LAYOUT_VERSION, orden: keys, ocultos: [] });
    const elements = keys.map((key, index) => ({ ...firstOf(resumen, "kpi"), id: key, pos: { x: 0, y: 5 - index, w: 6, h: 2 } }));
    const applied = applyLayout(elements, layout);
    expect(applied.personalized).toBe(true);
    expect(applied.elements.map((element) => element.id)).toEqual(keys);
  });

  it("con disposición personal válida manda esa; de otra versión se ignora", () => {
    const saved = { version: LAYOUT_VERSION, orden: ["a:dos", "b:uno"], ocultos: ["b:uno"] };
    expect(effectiveLayout(saved, ["b:uno", "a:dos"])).toBe(saved);
    expect(effectiveLayout({ ...saved, version: LAYOUT_VERSION + 1 }, ["b:uno", "a:dos"]).orden).toEqual(["b:uno", "a:dos"]);
  });

  it("un elemento fijado después de guardar la disposición aparece al final, visible", () => {
    const saved = { version: LAYOUT_VERSION, orden: ["a:dos"], ocultos: [] };
    const elements = ["a:dos", "b:nuevo"].map((key) => ({ ...firstOf(resumen, "kpi"), id: key }));
    expect(applyLayout(elements, effectiveLayout(saved, ["a:dos", "b:nuevo"])).elements.map((element) => element.id)).toEqual(["a:dos", "b:nuevo"]);
  });
});
