import { describe, expect, it } from "vitest";

import { DEFAULT_REPORTS } from "./defaults";
import { applyLayout, elementLabel, flowWidths, LAYOUT_VERSION, sanitizeLayout } from "./layout";

const resumen = DEFAULT_REPORTS.find((report) => report.slug === "resumen")!;
const ids = (elements: { id: string }[]) => elements.map((element) => element.id);

describe("applyLayout", () => {
  it("sin preferencia, el orden de la rejilla", () => {
    const { elements, personalized } = applyLayout(resumen.elementos, null);
    expect(personalized).toBe(false);
    expect(elements).toHaveLength(resumen.elementos.length);
  });

  it("reordena, oculta y añade al final lo que no estaba guardado", () => {
    const all = ids(applyLayout(resumen.elementos, null).elements);
    const [first, second, ...rest] = all;
    const saved = { version: LAYOUT_VERSION, orden: [second!, first!, ...rest.slice(1), "ya-no-existe"], ocultos: [rest[1]!] };
    const result = ids(applyLayout(resumen.elementos, saved).elements);
    expect(result.slice(0, 2)).toEqual([second, first]);
    expect(result).not.toContain(rest[1]);
    expect(result).not.toContain("ya-no-existe");
    // rest[0] no estaba en el orden guardado: aparece al final.
    expect(result.at(-1)).toBe(rest[0]);
  });

  it("una versión desconocida se ignora", () => {
    expect(applyLayout(resumen.elementos, { version: 99, orden: [], ocultos: [] }).personalized).toBe(false);
  });
});

describe("sanitizeLayout", () => {
  const all = ids(applyLayout(resumen.elementos, null).elements);
  it("acepta un orden completo de bloques reales", () => {
    expect(sanitizeLayout(resumen.elementos, [...all].reverse(), [all[0]])).toEqual({ version: LAYOUT_VERSION, orden: [...all].reverse(), ocultos: [all[0]] });
  });
  it("rechaza ids inventados, órdenes incompletos u ocultarlo todo", () => {
    expect(sanitizeLayout(resumen.elementos, all.slice(1), [])).toBeNull();
    expect(sanitizeLayout(resumen.elementos, [...all, all[0]], [])).toBeNull();
    expect(sanitizeLayout(resumen.elementos, all, all)).toBeNull();
    expect(sanitizeLayout(resumen.elementos, "x", [])).toBeNull();
  });
});

describe("elementLabel", () => {
  it("usa el título o el tipo de bloque", () => {
    const labels = resumen.elementos.map(elementLabel);
    expect(labels).toContain("Indicadores");
    expect(labels).toContain("De los ingresos al resultado");
  });
});

describe("flowWidths", () => {
  it("llena cada fila de 12 columnas sin dejar huecos", () => {
    expect(flowWidths([12, 7, 5])).toEqual([12, 7, 5]);
    // Al ocultar el bloque de 5, el de 7 ocupa la fila entera.
    expect(flowWidths([12, 7, 12])).toEqual([12, 12, 12]);
    expect(flowWidths([4, 4])).toEqual([6, 6]);
    expect(flowWidths([6, 3, 6])).toEqual([8, 4, 12]);
  });
});
