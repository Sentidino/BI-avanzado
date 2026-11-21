import { describe, expect, it } from "vitest";

import { engineFilters, filterHref, parseFilters } from "./filters";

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
