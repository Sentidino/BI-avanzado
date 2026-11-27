import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { BlockResult, Coverage } from "@/lib/reports/bi-plus-blocks";
import type { BiPlusElement } from "@/lib/reports/schema";

import { BiPlusBlockView, coverageLine, NO_DIFFERENCES } from "./bi-plus-blocks";

const coverage = (extra: Partial<Coverage> = {}): Coverage => ({
  total: 20, implementados: 12, ejecutados: 12, conformes: 10, incidencias: 1, revision: 1, no_probado: 0, no_aplica: 0, sin_resultado: 8, hay_revision: true,
  reglas: [{ regla: "G01", nombre: "Integridad de asientos", familia: "integridad", estado: "conforme", excepciones: 0, motivo: null }],
  ...extra,
});
const element = (bloque: BiPlusElement["bloque"]): BiPlusElement =>
  ({ id: "b", tipo: "bi_plus", bloque, familias: [], limite: 25, solo_abiertos: true, pos: { x: 0, y: 0, w: 12, h: 1 }, aplica: [] }) as BiPlusElement;
const html = (bloque: BiPlusElement["bloque"], result: BlockResult) => renderToStaticMarkup(createElement(BiPlusBlockView, { element: element(bloque), result }));

describe("pintado de los bloques de BI+", () => {
  it("un informe sin hallazgos dice «sin diferencias en los controles ejecutados» y enseña la cobertura", () => {
    const out = html("hallazgos", { bloque: "hallazgos", familias: [], solo_abiertos: true, total: 0, hallazgos: [], cobertura: coverage() });
    expect(NO_DIFFERENCES.toLowerCase()).toBe("sin diferencias en los controles ejecutados");
    expect(out).toContain(NO_DIFFERENCES);
    expect(out).toContain("12 de 20 controles ejecutados");
    expect(out).toContain("8 sin resultado");
  });

  it("sin ninguna revisión no afirma que no haya diferencias", () => {
    const out = html("hallazgos", { bloque: "hallazgos", familias: [], solo_abiertos: true, total: 0, hallazgos: [], cobertura: coverage({ hay_revision: false, ejecutados: 0, sin_resultado: 20, reglas: [] }) });
    expect(out).not.toContain(NO_DIFFERENCES);
    expect(out).toContain("Todavía no hay revisión");
  });

  it("lo restringido no se pinta y un error se muestra dentro de su bloque", () => {
    expect(html("plan", { bloque: "restringido", mensaje: "No." })).toBe("");
    expect(html("plan", { bloque: "error", mensaje: "El motor no responde." })).toContain("El motor no responde.");
  });

  it("la cobertura enseña las cifras y cada control con su resultado", () => {
    const out = html("cobertura", { bloque: "cobertura", familias: [], cobertura: coverage() });
    expect(out).toContain("Controles del alcance");
    expect(out).toContain("Integridad de asientos");
    expect(out).toContain("Cobertura de los controles");
  });

  it("el contexto indica corte, marco, materialidad y versión de las reglas", () => {
    const out = html("contexto", {
      bloque: "contexto", corte: "2026-10-31", sincronizacion: 7, version_catalogo: 1, version_reglas: "2026-11-29.1", ejecucion: 3, cuadre_correcto: true,
      materialidad: "1500.00", marco: "pgc", periodo: { desde: "2026-01-01", hasta: "2026-12-31" }, empresa: null,
    });
    expect(out).toContain("Corte de datos");
    expect(out).toContain("31 oct 2026");
    expect(out).toContain("2026-11-29.1");
    expect(out).toContain("Todas las empresas");
  });

  it("las limitaciones listan los avisos y los controles no probados con su motivo", () => {
    const out = html("limitaciones", { bloque: "limitaciones", avisos: ["Aviso uno."], sin_resultado: [{ regla: "P06", nombre: "Compra de inmovilizado", motivo: "Regla de juicio." }] });
    expect(out).toContain("Aviso uno.");
    expect(out).toContain("Controles no probados");
    expect(out).toContain("Regla de juicio.");
  });

  it("la línea de cobertura sin revisión lo dice", () => {
    expect(coverageLine(coverage({ hay_revision: false }))).toContain("Todavía no se ha ejecutado ninguna revisión");
  });
});
