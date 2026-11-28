import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const bi = vi.hoisted(() => ({
  getAuditSettings: vi.fn(),
  getControlCatalog: vi.fn(),
  getFiscalSummary: vi.fn(),
  getLatestRun: vi.fn(),
  getPlan: vi.fn(),
  listFindings: vi.fn(),
}));
vi.mock("@/lib/bi-plus", () => bi);
const store = vi.hoisted(() => ({ latestNarrative: vi.fn() }));
vi.mock("@/lib/reports/narrative-store", () => store);

import { EngineError } from "@/lib/engine";

import { loadBiPlusBlocks, outputHash, type BlockResult } from "./bi-plus-blocks";
import type { BiPlusElement } from "./schema";

const control = (id: string, familia: string) => ({ id, familia, nombre: `Control ${id}`, datos: "disponibles", fuentes: [], estado: "implementado" });
const CATALOG = {
  version: 1,
  familias: [],
  controles: [control("G01", "integridad"), control("G02", "integridad"), control("P01", "pyg"), control("P02", "pyg"), control("F01", "fiscal")],
  resumen: { total: 5, implementados: 5, datos: {} },
  corte: { sincronizacion_id: 7, fin: "2026-10-31", cuadre_correcto: true },
};
const result = (regla: string, estado: string) => ({ regla, nombre: `Control ${regla}`, estado, poblacion: 10, evaluados: 10, excepciones: estado === "incidencia" ? 2 : 0, motivo: null });
const RUN = {
  ejecucion: {
    id: 3, estado: "ok", corte: "2026-10-31", sincronizacion_id: 7, version_catalogo: 1, version_reglas: "2026-11-29.1", iniciado: "", finalizado: "",
    resultados: [result("G01", "conforme"), result("P01", "incidencia"), result("P02", "conforme")],
    cobertura: { total: 5, ejecutados: 3, conformes: 2, incidencias: 1, revision: 0, sin_resultado: 2 },
  },
  corte: CATALOG.corte,
  hallazgos: { pendientes: 0, vencidos: 0, sin_responsable: 0 },
};
const SCOPE = { desde: "2026-01-01", hasta: "2026-12-31" };
const element = (extra: Record<string, unknown>): BiPlusElement =>
  ({ id: "b", tipo: "bi_plus", bloque: "hallazgos", familias: [], limite: 25, solo_abiertos: true, pos: { x: 0, y: 0, w: 12, h: 1 }, aplica: [], ...extra }) as BiPlusElement;

beforeEach(() => {
  vi.resetAllMocks();
  bi.getControlCatalog.mockResolvedValue(CATALOG);
  bi.getLatestRun.mockResolvedValue(RUN);
  bi.listFindings.mockResolvedValue({ total: 0, pagina: 1, por_pagina: 25, hallazgos: [] });
  bi.getAuditSettings.mockResolvedValue({ materialidad: "1500.00", marco: "pgc", actualizado: null });
});

describe("bloques de BI+ de un informe", () => {
  it("sin hallazgos devuelve cero y la cobertura de la última revisión", async () => {
    const { blocks, meta } = await loadBiPlusBlocks("t", [element({})], SCOPE);
    expect(blocks.get("b")).toMatchObject({ bloque: "hallazgos", total: 0, hallazgos: [], cobertura: { total: 5, ejecutados: 3, sin_resultado: 2, hay_revision: true } });
    expect(meta).toEqual({ corte: "2026-10-31", sincronizacion: 7, ejecucion: 3, version_catalogo: 1, version_reglas: "2026-11-29.1" });
  });

  it("filtra por las reglas de las familias y la cobertura es la de esa familia", async () => {
    const { blocks } = await loadBiPlusBlocks("t", [element({ familias: ["pyg"] })], SCOPE);
    expect(bi.listFindings).toHaveBeenCalledWith("t", expect.objectContaining({ regla: ["P01", "P02"] }));
    expect(blocks.get("b")).toMatchObject({ cobertura: { total: 2, ejecutados: 2, conformes: 1, incidencias: 1, sin_resultado: 0 } });
  });

  it("una familia sin controles no pide todos los hallazgos", async () => {
    const { blocks } = await loadBiPlusBlocks("t", [element({ familias: ["inexistente"] })], SCOPE);
    expect(bi.listFindings).not.toHaveBeenCalled();
    expect(blocks.get("b")).toMatchObject({ total: 0, cobertura: { total: 0 } });
  });

  it("pide solo los abiertos o todos según el bloque", async () => {
    await loadBiPlusBlocks("t", [element({})], SCOPE);
    expect(bi.listFindings.mock.calls[0]?.[1].estado).toContain("abierto");
    await loadBiPlusBlocks("t", [element({ solo_abiertos: false })], SCOPE);
    expect(bi.listFindings.mock.calls[1]?.[1].estado).toEqual([]);
  });

  it("sin revisión lo dice: no hay cobertura ni se afirma que no haya diferencias", async () => {
    bi.getLatestRun.mockResolvedValue({ ...RUN, ejecucion: null });
    const { blocks } = await loadBiPlusBlocks("t", [element({})], SCOPE);
    expect(blocks.get("b")).toMatchObject({ cobertura: { hay_revision: false, ejecutados: 0, sin_resultado: 5 } });
  });

  it("sin permiso sobre BI+ el bloque queda restringido y los demás siguen", async () => {
    bi.getPlan.mockRejectedValue(new EngineError("restricted", "Tu usuario no tiene acceso a BI+."));
    const { blocks } = await loadBiPlusBlocks("t", [element({ id: "p", bloque: "plan" }), element({ id: "c", bloque: "limitaciones" })], SCOPE);
    expect(blocks.get("p")).toEqual({ bloque: "restringido", mensaje: "Tu usuario no tiene acceso a BI+." });
    expect(blocks.get("c")?.bloque).toBe("limitaciones");
  });

  it("un fallo del motor queda en su bloque sin tumbar el informe", async () => {
    bi.getFiscalSummary.mockRejectedValue(new EngineError("unreachable", "El motor no responde."));
    const { blocks } = await loadBiPlusBlocks("t", [element({ id: "f", bloque: "conciliacion_fiscal" }), element({ id: "x", bloque: "contexto" })], SCOPE);
    expect(blocks.get("f")).toEqual({ bloque: "error", mensaje: "El motor no responde." });
    expect(blocks.get("x")).toMatchObject({ bloque: "contexto", materialidad: "1500.00", corte: "2026-10-31" });
  });

  it("la conciliación fiscal usa el ejercicio del final del periodo", async () => {
    bi.getFiscalSummary.mockResolvedValue({ ejercicio: 2026, empresa: { id: 1, nombre: "Acme" }, controles: [], faltan: [] });
    await loadBiPlusBlocks("t", [element({ bloque: "conciliacion_fiscal" })], { ...SCOPE, company: 1 });
    expect(bi.getFiscalSummary).toHaveBeenCalledWith("t", 1, 2026);
  });

  it("las limitaciones avisan de los controles sin resultado y de un cuadre fallido", async () => {
    bi.getLatestRun.mockResolvedValue({ ...RUN, corte: { ...CATALOG.corte, cuadre_correcto: false } });
    const { blocks } = await loadBiPlusBlocks("t", [element({ bloque: "limitaciones" })], SCOPE);
    const block = blocks.get("b") as Extract<BlockResult, { bloque: "limitaciones" }>;
    expect(block.avisos.join(" ")).toContain("2 de 5 controles del catálogo no tienen resultado");
    expect(block.avisos.join(" ")).toContain("no cuadra al céntimo");
  });
});

describe("huella de la salida", () => {
  const a = new Map<string, BlockResult>([["x", { bloque: "limitaciones", avisos: ["uno"], sin_resultado: [] }]]);

  it("es un sha256 estable, sea cual sea el orden de las claves", () => {
    const reordered = new Map<string, BlockResult>([["x", { sin_resultado: [], avisos: ["uno"], bloque: "limitaciones" }]]);
    expect(outputHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(outputHash(reordered)).toBe(outputHash(a));
  });

  it("cambia si cambia la salida", () => {
    const changed = new Map<string, BlockResult>([["x", { bloque: "limitaciones", avisos: ["dos"], sin_resultado: [] }]]);
    expect(outputHash(changed)).not.toBe(outputHash(a));
  });

  it("sin acceso a BI+ la narrativa guardada no se enseña ni se lee", async () => {
    bi.getLatestRun.mockRejectedValue(new EngineError("restricted", "Sin acceso a BI+."));
    store.latestNarrative.mockResolvedValue({ texto: "Ventas de 1.000 €" });
    const { blocks } = await loadBiPlusBlocks("t", [element({ id: "n", bloque: "narrativa" })], SCOPE, { slug: "informe" });
    expect(blocks.get("n")).toEqual({ bloque: "restringido", mensaje: "Sin acceso a BI+." });
    expect(store.latestNarrative).not.toHaveBeenCalled();
  });
});
