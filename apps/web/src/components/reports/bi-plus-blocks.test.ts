import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
// El botón llama a una acción de servidor (con sesión): aquí solo importa que esté y con qué datos.
vi.mock("@/components/reports/narrative-button", async () => {
  const { createElement: h } = await import("react");
  return { NarrativeButton: (props: { hasSaved: boolean; disabled?: string }) => h("button", { "data-narrative-button": props.hasSaved ? "again" : "first", disabled: Boolean(props.disabled) }, props.hasSaved ? "Volver a redactar" : "Redactar con Claude") };
});

import type { BlockResult, Coverage } from "@/lib/reports/bi-plus-blocks";
import type { BiPlusElement } from "@/lib/reports/schema";

import { BiPlusBlockView, coverageLine, NARRATIVE_FOOTER, NO_DIFFERENCES } from "./bi-plus-blocks";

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

describe("pintado de la narrativa", () => {
  const SCOPE = { desde: "2026-01-01", hasta: "2026-12-31" };
  const content = {
    narrativa: {
      gerencia: {
        resumen: { texto: "Se han ejecutado 12 de 20 controles.", evidencias: ["cobertura", "hallazgo:12"] },
        puntos: [{ hecho: "El hallazgo 12 suma 12.500,00 €.", significado: "Puede distorsionar los ingresos.", abrir: "/bi-plus/hallazgos/12", responsable: null, evidencias: ["hallazgo:12", "control:P01"] }],
        decision: { texto: "Priorizar el hallazgo 12.", evidencias: ["hallazgo:12"] },
      },
      anexo: { notas: [{ texto: "El control P01 tiene una incidencia.", evidencias: ["control:P01"] }], limitaciones: ["8 controles sin resultado."] },
    },
    suprimidos: [{ donde: "Punto 2 para gerencia", motivo: "Incluye una cifra que no está en los datos del informe o la da con otra unidad." }],
  };
  const saved = { id: "1", contenido: content, corte: "2026-10-31", huella: "a".repeat(64), creado: "2026-11-29T10:00:00.000Z", autor: "Ana Gómez", model: "m" };
  const block = (extra: Record<string, unknown> = {}): BlockResult => ({ bloque: "narrativa", hay_contenido: true, guardada: saved, desfasada: false, huella: "a".repeat(64), alcance: SCOPE, ...extra }) as unknown as BlockResult;
  const view = (result: BlockResult) => renderToStaticMarkup(createElement(BiPlusBlockView, { element: element("narrativa"), result, slug: "auditoria-integral" }));

  it("sin narrativa dice que no la hay y ofrece redactarla", () => {
    const out = view(block({ guardada: null }));
    expect(out).toContain("Todavía no hay narrativa");
    expect(out).toContain('data-narrative-button="first"');
  });

  it("enseña el informe a gerencia con hecho, significado, qué abrir y quién lo resuelve", () => {
    const out = view(block());
    for (const text of ["Para la gerencia", "Qué pasa:", "Qué significa:", "Qué abrir:", "/bi-plus/hallazgos/12", "Quién lo resuelve: sin responsable asignado", "Decisión propuesta:", "Se han ejecutado 12 de 20 controles."]) expect(out).toContain(text);
    expect(out).toContain('data-narrative-button="again"');
  });

  it("cada evidencia se enseña y las de hallazgos llevan a su pantalla", () => {
    const out = view(block());
    expect(out).toContain('href="/bi-plus/hallazgos/12"');
    expect(out).toContain("Control P01");
    expect(out).toContain("Cobertura");
  });

  it("incluye el anexo para la asesoría con sus notas y limitaciones", () => {
    const out = view(block());
    expect(out).toContain("Anexo para la asesoría");
    expect(out).toContain("El control P01 tiene una incidencia.");
    expect(out).toContain("8 controles sin resultado.");
  });

  it("dice que se ha suprimido lo que no pasó la verificación, con el motivo", () => {
    const out = view(block());
    expect(out).toContain("Se ha suprimido 1 afirmación");
    expect(out).toContain("Punto 2 para gerencia");
    expect(out).toContain("Incluye una cifra que no está en los datos");
  });

  it("si los datos han cambiado la marca como desfasada", () => {
    expect(view(block({ desfasada: true }))).toContain("Narrativa desfasada");
    expect(view(block())).not.toContain("Narrativa desfasada");
  });

  it("sin resumen verificable lo dice y no inventa uno", () => {
    const stripped = { ...saved, contenido: { ...content, narrativa: { ...content.narrativa, gerencia: { ...content.narrativa.gerencia, resumen: null } } } };
    expect(view(block({ guardada: stripped }))).toContain("No hay un resumen verificable.");
  });

  it("sin resultados de BI+ el botón está desactivado y dice por qué; el pie recuerda que Claude no calcula", () => {
    expect(view(block({ guardada: null, hay_contenido: false }))).toContain("disabled");
    expect(view(block())).toContain(NARRATIVE_FOOTER);
    expect(NARRATIVE_FOOTER).toContain("Claude no calcula");
  });
});
