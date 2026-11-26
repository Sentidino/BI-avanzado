import { describe, expect, it } from "vitest";

import type { AuditRun, Diagnostic, FindingDetailData, FindingList, FiscalOverview, ImprovementPlan } from "@/lib/bi-plus-schema";

import { compactAuditSummary, compactDiagnostic, compactFinding, compactFindingList, compactFiscal, compactPlan } from "./audit-compact";
import { verifyNumbers } from "./numbers";

const run = {
  id: 1,
  estado: "completa",
  corte: "2026-11-25",
  sincronizacion_id: 7,
  version_catalogo: 1,
  version_reglas: "2026-11-26.4",
  iniciado: "2026-11-25T10:00:00+00:00",
  finalizado: null,
  resultados: [
    { regla: "G01", nombre: "Integridad de asientos", estado: "conforme", poblacion: 100, evaluados: 100, excepciones: 0, motivo: null },
    { regla: "B04", nombre: "Duplicado exacto en extracto", estado: "no_probado", poblacion: 0, evaluados: 0, excepciones: 0, motivo: "No se ha copiado ningún apunte de extracto." },
  ],
  cobertura: { total: 116, ejecutados: 1, conformes: 1, incidencias: 0, revision: 0, sin_resultado: 115 },
} as AuditRun;

describe("resumen de auditoría para el asistente", () => {
  it("sin revisión dice que nada está conforme y no inventa cobertura", () => {
    const summary = compactAuditSummary({ ejecucion: null, hallazgos: { pendientes: 0, vencidos: 0, sin_responsable: 0 } });
    expect(summary.ejecutada).toBe(false);
    expect(JSON.stringify(summary)).toContain("no aprueba nada");
    expect(summary).not.toHaveProperty("cobertura");
  });

  it("conserva la cobertura y el estado de cada control, con su motivo", () => {
    const summary = compactAuditSummary({ ejecucion: run, hallazgos: { pendientes: 3, vencidos: 1, sin_responsable: 2 } });
    expect(summary.ejecutada).toBe(true);
    expect(summary).toMatchObject({ cobertura: { ejecutados: 1, sin_resultado: 115 }, hallazgos: { pendientes: 3, vencidos: 1 } });
    const b04 = (summary.controles ?? []).find((c) => c.regla === "B04");
    expect(b04).toMatchObject({ estado: "no_probado", motivo: "No se ha copiado ningún apunte de extracto." });
    expect(summary.nota).toContain("no son «conforme»");
  });

  it("las cifras que escribe el asistente se verifican contra lo que devuelve la herramienta", () => {
    const summary = compactAuditSummary({ ejecucion: run, hallazgos: { pendientes: 3, vencidos: 1, sin_responsable: 2 } });
    expect(verifyNumbers("Hay 116 controles y se han ejecutado 1: 115 siguen sin resultado.", [summary], "").ok).toBe(true);
    const wrong = verifyNumbers("Se han ejecutado 40 controles.", [summary], "");
    expect(wrong.ok).toBe(false);
    expect(wrong.unsupported).toContain("40");
  });
});

describe("hallazgos para el asistente", () => {
  const detail = {
    id: 3,
    regla: "G01",
    regla_nombre: "Integridad de asientos",
    titulo: "1 asiento publicado descuadrado",
    empresa: "Empresa Demo",
    naturaleza: "tecnica",
    severidad: "critica",
    confianza: "alta",
    estado: "abierto",
    importe_observado: "0.01",
    impacto_confirmado: null,
    responsable: null,
    responsable_id: null,
    vence: null,
    hechos: ["La suma no es cero."],
    hipotesis: ["Copia incompleta."],
    falta_evidencia: ["Comprobación en Odoo."],
    impacto: [{ dimension: "Balance", importe: "0.01", nota: "Sin cuadrar." }],
    propuesta: "Comprobar en Odoo.",
    prueba_cierre: "G01 sin descuadres.",
    revision: 0,
    no_reaparece: false,
    evidencia: Array.from({ length: 14 }, (_, i) => ({ modelo: "account.move", registro_id: i + 1, referencia: `M${i}`, fecha: null, importe: "0.01" })),
    cronologia: Array.from({ length: 8 }, (_, i) => ({ fecha: "2026-11-25T10:00:00+00:00", quien: "Motor", tipo: "detectado", estado_anterior: null, estado_nuevo: "abierto", motivo: `n${i}` })),
    transiciones: ["en_revision"],
  } as FindingDetailData;

  it("separa hechos, hipótesis y evidencia que falta, y recorta la evidencia y la cronología", () => {
    const finding = compactFinding(detail);
    expect(finding.hechos_comprobados).toEqual(["La suma no es cero."]);
    expect(finding.explicaciones_alternativas).toEqual(["Copia incompleta."]);
    expect(finding.falta_evidencia).toEqual(["Comprobación en Odoo."]);
    expect(finding.evidencia.total).toBe(14);
    expect(finding.evidencia.primeras).toHaveLength(10);
    expect(finding.cronologia_reciente).toHaveLength(5);
    expect(finding.importe_observado).toBe("0.01"); // la cifra exacta del motor
  });

  it("la lista no inventa responsable ni vencimiento", () => {
    const list = compactFindingList({
      total: 1,
      pagina: 1,
      por_pagina: 25,
      hallazgos: [{ id: 3, regla: "G01", titulo: "x", empresa: null, naturaleza: "tecnica", severidad: "critica", confianza: "alta", estado: "abierto", importe_observado: "0.01", responsable: null, vence: null, actualizado: "2026-11-25T10:00:00+00:00", no_reaparece: false, vencido: false }],
    } as FindingList);
    expect(list.hallazgos[0]).toMatchObject({ responsable: null, vence: null, vencido: false });
  });
});

describe("plan, diagnóstico y fiscalidad para el asistente", () => {
  it("el plan conserva lo previsto y lo verificado por separado", () => {
    const plan = compactPlan({
      acciones: [],
      cartera: {
        previsto: { acciones: 2, sumadas: 1, no_sumadas_por_solape: [{ id: 2, titulo: "B", grupo: "x" }], bruto_primer_anio: "30000.00", neto_primer_anio: "15000.00", neto_anualizado: "60000.00", coste_inicial: "15000.00" },
        realizado: { acciones: 0, sumadas: 0, no_sumadas_por_solape: [], resultado_verificado: "0.00" },
        politica: "No se mezclan.",
      },
    } as unknown as ImprovementPlan);
    expect(plan.cartera.previsto.neto_primer_anio).toBe("15000.00");
    expect(plan.cartera.realizado.resultado_verificado).toBe("0.00");
    expect(plan.nota).toContain("no se suman");
  });

  it("el diagnóstico avisa de que los días del circulante son un ejemplo y recorta productos", () => {
    const row = { id: 1, nombre: "A", ventas: "1.00", coste: null, margen: null, margen_pct: null, con_coste: false };
    const company = {
      empresa_id: 1,
      empresa: "Demo",
      moneda: "EUR",
      ventas_anterior: "100.00",
      ventas_actual: "120.00",
      variacion: "20.00",
      residuo: "0.00",
      puente: [],
      productos_comparables: 1,
      productos_total: 9,
      productos: Array.from({ length: 9 }, () => ({ producto_id: 1, producto: "A", ventas_anterior: "1.00", ventas_actual: "2.00", cantidad_anterior: "1", cantidad_actual: "1", efecto_volumen: "0.00", efecto_mezcla: "0.00", efecto_precio: "1.00" })),
      rentabilidad: { productos: Array.from({ length: 9 }, () => row), clientes: [row], cobertura: { ventas_empresa: "120.00", ventas_con_coste: "0.00", porcentaje: "0.0000" }, notas: ["Sin coste no hay margen."] },
      circulante: { base_dias: 365, cobro: { dias: 10, base: "1.00", liberacion: "0.03" }, inventario: { dias: 10, base: "1.00", liberacion: "0.03" }, pago: { dias: 10, base: "1.00", liberacion: "0.03" }, notas: [] },
      equilibrio: { punto_equilibrio: null, motivo: "La tasa de contribución no es positiva." },
    };
    const data = compactDiagnostic({ periodo_actual: { desde: "a", hasta: "b" }, periodo_anterior: { desde: "a", hasta: "b" }, aviso: "x", corte: { sincronizacion_id: null, fin: null, cuadre_correcto: true }, empresas: [company] } as unknown as Diagnostic);
    const [c] = data.empresas;
    expect(c?.productos_con_mas_efecto).toHaveLength(5);
    expect(c?.margen_por_producto).toHaveLength(5);
    expect(c?.nota_circulante).toContain("supuesto de ejemplo");
    expect(c?.margen_por_producto[0]).toMatchObject({ margen: null, con_coste: false }); // sin coste, sin margen
  });

  it("la fiscalidad nunca devuelve cumplimiento ni fecha límite y resume las reglas por estado", () => {
    const fiscal = compactFiscal({
      empresas: [{ id: 1, nombre: "Empresa Demo" }],
      empresa: { id: 1, nombre: "Empresa Demo" },
      perfil: { vigente_desde: "2024-01-01", territorio: "navarra", criterio_caja: null, sii: null, prorrata: null, actualizado: null },
      obligaciones: [{ id: "iva_303", nombre: "IVA", impuesto: "iva", estado: "no_aplica_regla_estatal", motivo: "Foral.", reglas: [], declaracion: "no_cargada", declaraciones: 0, cumplimiento: null, fecha_limite: null, fecha_limite_nota: "x" }],
      reglas: [{ estado: "draft" }, { estado: "verified" }, { estado: "verified" }],
    } as unknown as FiscalOverview);
    expect(fiscal.obligaciones[0]).toMatchObject({ cumplimiento: null, fecha_limite: null, estado: "no_aplica_regla_estatal" });
    expect(fiscal.reglas_registradas).toEqual({ draft: 1, verified: 2, retired: 0 });
    expect(fiscal.nota).toContain("no asesoramiento");
  });
});
