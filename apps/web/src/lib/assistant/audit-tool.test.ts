import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  class EngineError extends Error {
    constructor(
      readonly kind: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { EngineError, scope: { comercial: null as number | null } };
});

vi.mock("@/lib/engine", () => ({ EngineError: state.EngineError, engineFetch: vi.fn() }));
vi.mock("@/lib/scope", () => ({
  currentScope: async () => state.scope,
  restricted: () => new state.EngineError("restricted", "Tu usuario solo ve los datos de su cartera comercial."),
}));
vi.mock("@/lib/metrics", () => ({ queryMetrics: vi.fn() }));
vi.mock("@/lib/dashboard", () => ({ getEntries: vi.fn(), getInvoices: vi.fn() }));
vi.mock("@/lib/forecasts", () => ({ getForecasts: vi.fn() }));
vi.mock("@/lib/simulador", () => ({ getSimLabForPlan: vi.fn(), listSimScenarios: vi.fn(), compareSimScenarios: vi.fn(), simHelpEnabled: vi.fn() }));
vi.mock("@/lib/bi-plus", () => ({
  getLatestRun: vi.fn(),
  listFindings: vi.fn(),
  getFinding: vi.fn(),
  getPlan: vi.fn(),
  getDiagnostic: vi.fn(),
  getFiscal: vi.fn(),
  getSituation: vi.fn(),
  getRecommendations: vi.fn(),
  getFiscalSummary: vi.fn(),
  getApplicability: vi.fn(),
  getMarginBridge: vi.fn(),
}));

import { getApplicability, getMarginBridge, getDiagnostic, getFinding, getFiscal, getFiscalSummary, getLatestRun, getPlan, getRecommendations, getSituation, listFindings } from "@/lib/bi-plus";

import { TOOLS, newToolContext, runTool } from "./tools";

const run = {
  id: 1,
  estado: "completa",
  corte: "2026-11-25",
  sincronizacion_id: 7,
  version_catalogo: 1,
  version_reglas: "2026-11-26.4",
  iniciado: "2026-11-25T10:00:00+00:00",
  finalizado: null,
  resultados: [{ regla: "G01", nombre: "Integridad", estado: "conforme", poblacion: 100, evaluados: 100, excepciones: 0, motivo: null }],
  cobertura: { total: 116, ejecutados: 1, conformes: 1, incidencias: 0, revision: 0, sin_resultado: 115 },
};

describe("herramienta auditoria del asistente", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.scope.comercial = null;
  });

  it("está declarada, es de solo lectura y no admite parámetros extra", () => {
    const tool = TOOLS.find((t) => t.name === "auditoria");
    expect(tool).toBeDefined();
    const schema = tool?.input_schema as unknown as { required: string[]; additionalProperties: boolean };
    expect(schema.required).toEqual(["tipo"]);
    expect(schema.additionalProperties).toBe(false);
    expect(tool?.description).toContain("solo lectura");
  });

  it("el resumen devuelve la cobertura del motor y guarda los datos para verificar las cifras", async () => {
    vi.mocked(getLatestRun).mockResolvedValue({ ejecucion: run, corte: { sincronizacion_id: 7, fin: null, cuadre_correcto: true }, hallazgos: { pendientes: 3, vencidos: 1, sin_responsable: 2 } } as never);
    const context = newToolContext("t1");
    const result = await runTool("auditoria", { tipo: "resumen" }, context);
    expect(result.isError).toBe(false);
    expect(JSON.parse(result.content)).toMatchObject({ ejecutada: true, cobertura: { total: 116, sin_resultado: 115 }, hallazgos: { pendientes: 3 } });
    expect(context.data).toHaveLength(1);
  });

  it("los hallazgos piden por defecto solo los que quedan por resolver", async () => {
    vi.mocked(listFindings).mockResolvedValue({ total: 0, pagina: 1, por_pagina: 25, hallazgos: [] } as never);
    await runTool("auditoria", { tipo: "hallazgos" }, newToolContext("t1"));
    const query = vi.mocked(listFindings).mock.calls[0]?.[1];
    expect(query?.estado).toEqual(["abierto", "en_revision", "confirmado", "accion_pendiente", "pendiente_verificacion"]);
    await runTool("auditoria", { tipo: "hallazgos", estado: ["cerrado"], severidad: ["critica"], regla: "G01" }, newToolContext("t1"));
    expect(vi.mocked(listFindings).mock.calls[1]?.[1]).toMatchObject({ estado: ["cerrado"], severidad: ["critica"], regla: ["G01"] });
  });

  it("una ficha sin id se rechaza y con id se pide al motor", async () => {
    const missing = await runTool("auditoria", { tipo: "hallazgo" }, newToolContext("t1"));
    expect(missing.isError).toBe(true);
    expect(getFinding).not.toHaveBeenCalled();
    vi.mocked(getFinding).mockRejectedValue(new state.EngineError("rejected", "Ese hallazgo no existe."));
    const result = await runTool("auditoria", { tipo: "hallazgo", id: 99 }, newToolContext("t1"));
    expect(result).toEqual({ content: "El motor no ha podido responder: Ese hallazgo no existe.", isError: true });
  });

  it("quien solo ve su cartera comercial no accede a nada de BI+", async () => {
    state.scope.comercial = 7;
    for (const tipo of ["resumen", "hallazgos", "plan", "diagnostico", "fiscal", "situacion", "recomendaciones", "fiscal_resumen", "aplicabilidad", "margen"] as const) {
      const result = await runTool("auditoria", { tipo }, newToolContext("t1"));
      expect(result.isError, tipo).toBe(true);
      expect(result.content).toContain("No disponible para este usuario");
    }
    for (const fn of [getLatestRun, listFindings, getPlan, getDiagnostic, getFiscal, getSituation, getRecommendations, getFiscalSummary, getApplicability, getMarginBridge]) expect(fn).not.toHaveBeenCalled();
  });

  it("sin acceso al módulo, el error del motor llega como «no disponible»", async () => {
    vi.mocked(getPlan).mockRejectedValue(new state.EngineError("restricted", "Tu usuario no tiene acceso a Sentidiño BI+."));
    const result = await runTool("auditoria", { tipo: "plan" }, newToolContext("t1"));
    expect(result.isError).toBe(true);
    expect(result.content).toContain("No disponible para este usuario");
  });

  it("rechaza parámetros que no existen o fuera de rango", async () => {
    expect((await runTool("auditoria", { tipo: "borrar" }, newToolContext("t1"))).isError).toBe(true);
    expect((await runTool("auditoria", { tipo: "hallazgos", limite: 500 }, newToolContext("t1"))).isError).toBe(true);
    expect((await runTool("auditoria", { tipo: "hallazgos", regla: "'; DROP" }, newToolContext("t1"))).isError).toBe(true);
    expect((await runTool("auditoria", { tipo: "resumen", extra: 1 }, newToolContext("t1"))).isError).toBe(true);
  });

  const company = { id: 2, nombre: "Filial Lisboa", moneda: "EUR" };
  const situation = {
    empresas: [{ id: 1, nombre: "Empresa Demo", moneda: "EUR" }, company],
    empresa: company,
    motivo: null,
    indicadores: {
      periodo: { desde: "2026-01-01", hasta: "2026-12-31" },
      periodo_comparacion: { desde: "2025-01-01", hasta: "2025-12-31" },
      comparacion_completa: true,
      primer_apunte: "2025-01-20",
      bloques: [{ id: "liquidez", titulo: "Caja y circulante", indicadores: [{ id: "fondo_maniobra", nombre: "Fondo de maniobra", descripcion: "Activo corriente menos pasivo corriente.", formula: "Saldo de…", unidad: "moneda", sentido: "sube_bueno", foto_actual: false, valor: "-1200.50", anterior: "300", variacion: "-1500.50", variacion_pct: "-500.1667", lectura: "empeora" }] }],
    },
    fiabilidad: { ultima_sincronizacion: "2026-11-26T08:00:00+00:00", cuadre_correcto: true, revision: null },
    atencion: { resumen: { pendientes: 0, vencidos: 0, sin_responsable: 0 }, total: 0, principales: [] },
    fiscal: { territorio: null, obligaciones: 8, por_estado: { pendiente: 8 }, declaraciones_cargadas: 0, ejercicio: 2026, conciliaciones: [{ regla: "F04", nombre: null, estado: "sin_ejecutar", motivo: null, hallazgos_abiertos: 0, importe_abierto: "0.00" }], conciliaciones_resumen: { conformes: 0, con_hallazgos: 0, sin_concluir: 1 }, deuda: { ejercicios: [2025, 2026], periodos: 0, con_saldo: 0, saldo_pendiente: "0.00", sin_declarado: 0 }, documentacion_pendiente: [{ id: "territorio", texto: "Falta indicar el territorio fiscal.", enlace: "/ajustes/fiscalidad" }] },
  };

  it("la situación es de una sola empresa y conserva las cifras exactas y su lectura", async () => {
    vi.mocked(getSituation).mockResolvedValue(situation as never);
    const context = newToolContext("t1");
    const result = await runTool("auditoria", { tipo: "situacion", empresa: 2 }, context);
    expect(result.isError).toBe(false);
    expect(getSituation).toHaveBeenCalledWith("t1", 2);
    const output = JSON.parse(result.content);
    expect(output.empresa).toEqual(company);
    expect(output.indicadores[0]).toMatchObject({ id: "fondo_maniobra", valor: "-1200.50", anterior: "300", lectura: "empeora", que_es: "Activo corriente menos pasivo corriente." });
    expect(output.fiabilidad.revision).toBeNull();
    expect(context.data).toHaveLength(1);
  });

  it("sin año anterior completo, la situación no ofrece periodo de comparación", async () => {
    vi.mocked(getSituation).mockResolvedValue({ ...situation, indicadores: { ...situation.indicadores, comparacion_completa: false } } as never);
    const output = JSON.parse((await runTool("auditoria", { tipo: "situacion" }, newToolContext("t1"))).content);
    expect(getSituation).toHaveBeenCalledWith("t1", undefined);
    expect(output.periodo_comparacion).toBeNull();
    expect(output.comparacion_completa).toBe(false);
  });

  it("las recomendaciones llegan con su evidencia, sin importes de ahorro y con las no evaluables", async () => {
    vi.mocked(getRecommendations).mockResolvedValue({
      empresas: [company],
      empresa: company,
      motivo: null,
      periodo: { desde: "2026-01-01", hasta: "2026-12-31" },
      evaluadas: 15,
      recomendaciones: [
        { id: "REC-LIQ-01", rol: "consultor", area: "liquidez", prioridad: "alta", titulo: "Corregir el fondo de maniobra negativo", por_que: "Riesgo de tensión de tesorería.", acciones: ["Revisar la previsión."], como_medir: "Fondo de maniobra.", limitaciones: "Puede ser estructural.", enlace: "/tesoreria", evidencias: [{ hecho: "fondo_maniobra", nombre: "Fondo de maniobra", unidad: "moneda", valor: "-1200.50", lectura: "empeora", motivo: null }], accion_id: 7 },
      ],
      no_evaluables: [{ id: "REC-AUD-01", titulo: "Resolver hallazgos fuera de plazo", motivo: "Todavía no hay ninguna revisión." }],
    } as never);
    const output = JSON.parse((await runTool("auditoria", { tipo: "recomendaciones", empresa: 2 }, newToolContext("t1"))).content);
    expect(getRecommendations).toHaveBeenCalledWith("t1", 2);
    expect(output.recomendaciones[0]).toMatchObject({ id: "REC-LIQ-01", papel: "consultor", ya_en_el_plan: true, que_hacer: ["Revisar la previsión."] });
    expect(output.recomendaciones[0].evidencias[0]).toEqual({ nombre: "Fondo de maniobra", unidad: "moneda", valor: "-1200.50", lectura: "empeora" });
    expect(output.no_evaluables).toHaveLength(1);
    expect(JSON.stringify(output)).not.toMatch(/ahorro_estimado|beneficio/);
  });

  it("la situación fiscal cuenta lo que falta, no da por aprobado un control sin probar y no inventa un cero", async () => {
    vi.mocked(getFiscalSummary).mockResolvedValue({
      empresas: [{ id: 1, nombre: "Empresa Demo" }],
      empresa: { id: 1, nombre: "Empresa Demo" },
      ejercicio: 2025,
      perfil: { vigente_desde: "2000-01-01", territorio: "peninsula_baleares", criterio_caja: null, sii: null, prorrata: null, actualizado: "2026-11-27T10:00:00+00:00" },
      periodos: [{ modelo: "111", periodo: "2T", declaracion: { tipo: "original", fecha_presentacion: "2026-07-20", justificante: null, versiones: 1 }, deuda: null }],
      controles: [{ regla: "F04", nombre: null, estado: "sin_ejecutar", motivo: null, hallazgos_abiertos: 0, importe_abierto: "0.00" }],
      revision: null,
      faltan: [{ id: "revision", texto: "Todavía no se ha ejecutado ninguna revisión.", enlace: "/bi-plus" }],
      nota: "x",
    } as never);
    const context = newToolContext("t1");
    const result = await runTool("auditoria", { tipo: "fiscal_resumen", empresa: 1, ejercicio: 2025 }, context);
    expect(result.isError).toBe(false);
    expect(getFiscalSummary).toHaveBeenCalledWith("t1", 1, 2025);
    const output = JSON.parse(result.content);
    expect(output.que_falta_para_concluir).toEqual(["Todavía no se ha ejecutado ninguna revisión."]);
    expect(output.controles_fiscales[0].estado).toBe("sin_ejecutar");
    expect(output.periodos[0].deuda).toContain("desconocido: no es cero");
    expect(output.nota).toContain("no afirma cumplimiento ni vencimiento");
    expect(context.data).toHaveLength(1);
    expect((await runTool("auditoria", { tipo: "fiscal_resumen", ejercicio: 1999 }, newToolContext("t1"))).isError).toBe(true);
  });

  it("aplicabilidad: devuelve pistas con su evidencia y el sector sin evaluar", async () => {
    vi.mocked(getApplicability).mockResolvedValue({
      empresas: [{ id: 1, nombre: "Demo" }],
      empresa: { id: 1, nombre: "Demo" },
      territorio: "peninsula_baleares",
      impuestos: [{ impuesto_id: 5, nombre: "IGIC 7%", uso: "sale", grupo: "IGIC", clases: ["igic"], lineas: 3, documentos: 2, primera: "2026-01-01", ultima: "2026-02-01" }],
      senales: [{ codigo: "territorio_incoherente", nivel: "alto", titulo: "Hay IGIC", detalle: "Revisar", evidencia: ["a", "b", "c", "d"] }],
      sector: { estado: "no_evaluable", motivo: "Falta la actividad." },
      nota: "Pistas.",
    } as never);
    const result = await runTool("auditoria", { tipo: "aplicabilidad", empresa: 1 }, newToolContext("t1"));
    expect(result.isError).toBe(false);
    expect(getApplicability).toHaveBeenCalledWith("t1", 1);
    const output = JSON.parse(result.content);
    expect(output.senales[0].evidencia).toHaveLength(3);
    expect(output.sector.estado).toBe("no_evaluable");
    expect(output.impuestos_usados[0].nombre).toBe("IGIC 7%");
  });

  it("margen: devuelve el puente y las causas como hipótesis", async () => {
    vi.mocked(getMarginBridge).mockResolvedValue({
      periodo_actual: { desde: "2025-12-01", hasta: "2026-11-30" },
      corte: {},
      empresas: [
        {
          empresa_id: 1, empresa: "Demo", moneda: "EUR", margen_anterior: "1190.00", margen_actual: "1170.00", variacion: "-20.00", residuo: "0.00",
          puente: [{ id: "inicio", nombre: "Margen del periodo anterior", tipo: "inicio", valor: "1190.00" }],
          arbol: { id: "variacion", nombre: "Variación del margen", valor: "-20.00", hijos: [
            { id: "coste_unitario", nombre: "Coste unitario", valor: "-150.00", productos: [{ producto_id: 1, producto: "A", valor: "-120.00" }], hipotesis: ["Cambio en el precio de compra."], falta_evidencia: ["Facturas de proveedor."] },
            { id: "nuevos", nombre: "Productos nuevos", valor: "200.00", productos: [], hipotesis: [], falta_evidencia: [] },
          ] },
          productos_comparables: 2, productos_total: 5, productos: [],
          cobertura: { ventas_actual: "2640.00", ventas_con_coste: "2420.00", porcentaje: "0.9167" }, notas: ["x"],
        },
      ],
    } as never);
    const result = await runTool("auditoria", { tipo: "margen", empresa: 1 }, newToolContext("t1"));
    expect(result.isError).toBe(false);
    expect(getMarginBridge).toHaveBeenCalledWith("t1", 1);
    const output = JSON.parse(result.content);
    expect(output.empresas[0].arbol).toHaveLength(1);
    expect(output.empresas[0].arbol[0].hipotesis[0]).toContain("precio de compra");
    expect(output.nota).toContain("hipótesis");
  });
});
