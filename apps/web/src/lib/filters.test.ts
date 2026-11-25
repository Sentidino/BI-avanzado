import { describe, expect, it } from "vitest";

import { engineFilters, filterHref, isCustomized, parentPeriod, parseFilters } from "./filters";

const today = "2026-11-21";

describe("parseFilters", () => {
  it("valores por defecto", () => {
    const state = parseFilters({}, today);
    expect(state).toMatchObject({ preset: "anio", comparison: "periodo_anterior", grain: "mes", company: null, cross: {} });
  });
  it("lee comparación, detalle, empresa y filtros cruzados", () => {
    const state = parseFilters(
      { periodo: "trimestre", comparar: "anio_anterior", detalle: "trimestre", empresa: "2", linea: "personal", cuenta: "640000" },
      today,
    );
    expect(state.range).toEqual({ desde: "2026-10-01", hasta: "2026-12-31" });
    expect(state).toMatchObject({ comparison: "anio_anterior", grain: "trimestre", company: 2, cross: { linea: "personal", cuenta: "640000" } });
  });
  it("descarta lo que no tiene la forma esperada", () => {
    const state = parseFilters(
      { comparar: "presupuesto", detalle: "dia", empresa: "1 OR 1=1", linea: "x'; DROP", cuenta: "abc", contacto: ["7", "8"] },
      today,
    );
    expect(state).toMatchObject({ comparison: "periodo_anterior", grain: "mes", company: null, cross: { contacto: "7" } });
  });
});

describe("filterHref", () => {
  const state = parseFilters({ periodo: "12m", empresa: "1", linea: "personal" }, today);
  it("conserva el estado", () => {
    expect(filterHref("/resultados", state)).toBe("/resultados?periodo=12m&empresa=1&linea=personal");
  });
  it("añade y quita filtros cruzados", () => {
    expect(filterHref("/resultados", state, { cross: { cuenta: "640000" }, hash: "detalle" })).toBe(
      "/resultados?periodo=12m&empresa=1&linea=personal&cuenta=640000#detalle",
    );
    expect(filterHref("/resultados", state, { cross: { linea: null } })).toBe("/resultados?periodo=12m&empresa=1");
  });
  it("un rango personalizado viaja como fechas", () => {
    const custom = parseFilters({ desde: "2026-01-01", hasta: "2026-03-31" }, today);
    expect(filterHref("/r", custom, { comparison: "anio_anterior", grain: "trimestre" })).toBe(
      "/r?desde=2026-01-01&hasta=2026-03-31&comparar=anio_anterior&detalle=trimestre",
    );
    expect(filterHref("/r", custom, { preset: "mes" })).toBe("/r?periodo=mes");
  });
});

describe("engineFilters", () => {
  it("solo pasa los filtros que la consulta admite", () => {
    const state = parseFilters({ empresa: "3", linea: "personal", cuenta: "640000" }, today);
    expect(engineFilters(state)).toEqual({ empresa: [3] });
    expect(engineFilters(state, ["linea", "cuenta"])).toEqual({ empresa: [3], linea: ["personal"], cuenta: [640000] });
  });
});

describe("parentPeriod", () => {
  const base = { preset: "personalizado" as const, comparison: "periodo_anterior" as const, grain: "mes" as const, company: null, cross: {} };
  it("de un mes sube a su trimestre, por meses", () => {
    expect(parentPeriod({ ...base, range: { desde: "2026-08-01", hasta: "2026-08-31" } })).toEqual({
      range: { desde: "2026-07-01", hasta: "2026-09-30" },
      grain: "mes",
      label: "tercer trimestre de 2026",
    });
  });
  it("de un trimestre sube a su año, por trimestres", () => {
    expect(parentPeriod({ ...base, range: { desde: "2026-04-01", hasta: "2026-06-30" } })).toEqual({
      range: { desde: "2026-01-01", hasta: "2026-12-31" },
      grain: "trimestre",
      label: "2026",
    });
  });
  it("un año, un rango libre o tres meses que no son trimestre no tienen nivel superior", () => {
    expect(parentPeriod({ ...base, range: { desde: "2026-01-01", hasta: "2026-12-31" } })).toBeNull();
    expect(parentPeriod({ ...base, range: { desde: "2026-02-10", hasta: "2026-03-31" } })).toBeNull();
    expect(parentPeriod({ ...base, range: { desde: "2026-02-01", hasta: "2026-04-30" } })).toBeNull();
    expect(parentPeriod({ ...base, range: { desde: "2024-02-01", hasta: "2024-02-29" } })?.label).toBe("primer trimestre de 2024");
  });
});

describe("isCustomized", () => {
  it("solo la vista inicial no se considera personalizada", () => {
    const initial = parseFilters({}, "2026-11-25");
    expect(isCustomized(initial)).toBe(false);
    expect(isCustomized({ ...initial, cross: { cliente: "7" } })).toBe(true);
    expect(isCustomized(parseFilters({ periodo: "mes" }, "2026-11-25"))).toBe(true);
  });
});
