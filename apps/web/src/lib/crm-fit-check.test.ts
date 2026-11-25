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

import { parseResponseConfig } from "./crm-fit-check";

describe("parseResponseConfig", () => {
  const base = { hora_inicio: "9", hora_fin: "18", objetivo_min: "240", objetivos: "Web: 60\nFeria = 480\n" };
  it("lee el horario, el objetivo general y los de cada canal", () => {
    expect(parseResponseConfig(base)).toEqual({ ok: true, value: { hora_inicio: 9, hora_fin: 18, objetivo_min: 240, objetivos: { Web: 60, Feria: 480 } } });
  });
  it("rechaza horarios al revés, objetivos vacíos y líneas que no se entienden", () => {
    expect(parseResponseConfig({ ...base, hora_inicio: "18", hora_fin: "9" }).ok).toBe(false);
    expect(parseResponseConfig({ ...base, objetivo_min: "" }).ok).toBe(false);
    const bad = parseResponseConfig({ ...base, objetivos: "Web una hora" });
    expect(!bad.ok && bad.errors[0]).toContain("Canal: minutos");
  });
});
