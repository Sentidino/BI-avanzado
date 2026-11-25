import { describe, expect, it } from "vitest";

import { parseAccountFact, parseFitConfig, parseList } from "./crm-fit-check";

describe("parseList", () => {
  it("separa por comas o líneas y quita vacíos y repetidos", () => {
    expect(parseList("Distribución, alimentación\nDISTRIBUCIÓN;; HORECA ")).toEqual(["Distribución", "alimentación", "HORECA"]);
  });
});

describe("parseFitConfig", () => {
  const base = { sectores: "Distribución", zonas: "", plantilla_min: "20", plantilla_max: "100", interes_dias: "30" };
  it("acepta la banda de 20 a 100 empleados del documento", () => {
    expect(parseFitConfig(base)).toEqual({ ok: true, value: { sectores: ["Distribución"], zonas: [], plantilla_min: 20, plantilla_max: 100, interes_dias: 30 } });
  });
  it("sin criterios también vale: el encaje quedará desconocido", () => {
    const parsed = parseFitConfig({ sectores: "", zonas: "", plantilla_min: "", plantilla_max: "", interes_dias: "30" });
    expect(parsed.ok && parsed.value.plantilla_min).toBeNull();
  });
  it("rechaza bandas al revés, decimales y vigencias fuera de rango", () => {
    expect(parseFitConfig({ ...base, plantilla_min: "200" }).ok).toBe(false);
    expect(parseFitConfig({ ...base, plantilla_max: "1.000" }).ok).toBe(false);
    expect(parseFitConfig({ ...base, interes_dias: "0" }).ok).toBe(false);
    expect(parseFitConfig({ ...base, interes_dias: "" }).ok).toBe(false);
  });
});

describe("parseAccountFact", () => {
  it("campos vacíos quedan sin dato", () => {
    expect(parseAccountFact({ plantilla: "50", sector: " Distribución ", zona: "" })).toEqual({ ok: true, value: { plantilla: 50, sector: "Distribución", zona: null } });
    expect(parseAccountFact({ plantilla: "unos 50", sector: "", zona: "" }).ok).toBe(false);
  });
});
