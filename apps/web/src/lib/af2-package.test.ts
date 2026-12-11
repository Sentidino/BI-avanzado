import { describe, expect, it } from "vitest";

import { ANALYSES, affectedLabels, chartRows, chartSeries, fact, isAnalysis, keyFacts, mainChart, packageSchema, type Af2Package } from "./af2-package";

const point = (x: string, valor: string | null, etiqueta: string) => ({ x, etiqueta, valor, estado: "previsto" as const });

const PACKAGE = {
  run_id: "5f0c2f6e-6a7b-4a8e-9f0a-1b2c3d4e5f60",
  plantilla: "weekly_liquidity",
  version_plantilla: "1",
  informe: "I05",
  estado: "partial",
  perimetro: { tipo: "company", empresa_id: 1, empresa: "Empresa Demo" },
  corte: "2027-01-03",
  moneda: "EUR",
  sincronizado: "2027-01-03T07:30:00+00:00",
  parametros: { supuestos: 3 },
  periodo_comparable: null,
  fuentes: ["Odoo: saldo contable de caja y bancos"],
  conciliacion: "no_medida",
  supuestos_version: "supuestos-3-v1",
  hechos: [
    { id: "downside_min", etiqueta: "Menor colchón sobre la reserva (adverso)", valor: "-60000.00", unidad: "moneda", naturaleza: "estimado", fecha: "2027-02-28", comparacion: null, cobertura: null, evidencias: ["calendario"] },
    { id: "linea_disponible", etiqueta: "Línea de crédito disponible", valor: null, unidad: "moneda", naturaleza: "observado", fecha: "2027-01-03", comparacion: null, cobertura: null, evidencias: [] },
  ],
  series: [
    { id: "holgura_base", etiqueta: "Colchón sobre la reserva (base)", grano: "semana", eje: "Semana", unidad: "moneda", escenario: "base", puntos: [point("2027-02-21", "185000.00", "Semana 7"), point("2027-02-28", "160000.00", "Semana 8")] },
    { id: "holgura_downside", etiqueta: "Colchón sobre la reserva (adverso)", grano: "semana", eje: "Semana", unidad: "moneda", escenario: "downside", puntos: [point("2027-02-21", "-35000.00", "Semana 7"), point("2027-02-28", null, "Semana 8")] },
  ],
  graficas: [{ id: "headroom_by_week", tipo: "lineas", titulo: "Colchón semanal sobre la reserva", series: ["holgura_base", "holgura_downside"], umbral: "0.00", umbral_etiqueta: "Reserva operativa cubierta" }],
  evidencias: [{ id: "calendario", tipo: "consulta", etiqueta: "Cobros y pagos previstos", referencia: { partidas: 12 } }],
  limitaciones: [{ codigo: "sin_lineas_de_credito", mensaje: "Faltan las líneas de crédito: se da la caja antes de financiación.", afecta: ["linea_disponible", "headroom_by_week"], detalle: null }],
  huella: "a".repeat(64),
  creado: "2027-01-03T08:00:00+00:00",
};

describe("paquete de resultados de AF2", () => {
  const pkg: Af2Package = packageSchema.parse(PACKAGE);

  it("valida la forma del motor y rechaza lo que no la cumple", () => {
    expect(pkg.hechos).toHaveLength(2);
    // Un importe como número (coma flotante) no es un paquete válido.
    expect(packageSchema.safeParse({ ...PACKAGE, hechos: [{ ...PACKAGE.hechos[0], valor: -60000 }] }).success).toBe(false);
    expect(packageSchema.safeParse({ ...PACKAGE, estado: "clarify" }).success).toBe(false);
    expect(packageSchema.safeParse({ ...PACKAGE, huella: "corta" }).success).toBe(false);
  });

  it("lo desconocido sigue siendo null, también en la tabla", () => {
    expect(fact(pkg, "linea_disponible")?.valor).toBeNull();
    expect(fact(pkg, "no_existe")).toBeUndefined();
    const chart = pkg.graficas[0]!;
    expect(chartSeries(pkg, chart).map((item) => item.id)).toEqual(["holgura_base", "holgura_downside"]);
    expect(chartRows(pkg, chart)).toEqual({
      columns: ["Semana", "Colchón sobre la reserva (base)", "Colchón sobre la reserva (adverso)"],
      rows: [
        { x: "2027-02-21", etiqueta: "Semana 7", valores: ["185000.00", "-35000.00"] },
        { x: "2027-02-28", etiqueta: "Semana 8", valores: ["160000.00", null] },
      ],
    });
  });

  it("dice a qué afecta una limitación con sus etiquetas", () => {
    expect(affectedLabels(pkg, pkg.limitaciones[0]!.afecta)).toEqual(["Línea de crédito disponible", "Colchón semanal sobre la reserva"]);
    expect(affectedLabels(pkg, ["no_existe"])).toEqual([]);
  });

  it("el resumen de un análisis sale del paquete: lo que falta no se inventa", () => {
    expect(mainChart(pkg)?.id).toBe("headroom_by_week");
    // Sin reserva no hay gráfica de colchón: se enseña la que haya.
    const partial = packageSchema.parse({ ...PACKAGE, graficas: [{ ...PACKAGE.graficas[0], id: "cash_by_week" }] });
    expect(mainChart(partial)?.id).toBe("cash_by_week");
    expect(mainChart(packageSchema.parse({ ...PACKAGE, graficas: [] }))).toBeUndefined();
    // De los cuatro hechos del resumen, el paquete de prueba no trae ninguno.
    expect(keyFacts(pkg)).toEqual([]);
    const facts = [
      { ...PACKAGE.hechos[0], id: "base_min", valor: "160000.00" },
      { ...PACKAGE.hechos[0], id: "base_argmin", valor: "8", unidad: "semanas" },
      { ...PACKAGE.hechos[1], id: "holgura_hoy" },
    ];
    const summary = keyFacts(packageSchema.parse({ ...PACKAGE, hechos: facts }));
    expect(summary.map((item) => [item.fact.id, item.fact.valor, item.detail?.id])).toEqual([
      ["holgura_hoy", null, undefined],
      ["base_min", "160000.00", "base_argmin"],
    ]);
    expect(keyFacts(packageSchema.parse({ ...PACKAGE, plantilla: "otra_plantilla" }))).toEqual([]);
  });

  it("la salud de la empresa (I01) tiene su pantalla, su gráfica y su resumen", () => {
    expect(isAnalysis("monthly_net_result")).toBe(true);
    expect(ANALYSES.monthly_net_result.href).toBe("/analisis-financiero/salud");
    const health = packageSchema.parse({
      ...PACKAGE,
      plantilla: "monthly_net_result",
      graficas: [{ ...PACKAGE.graficas[0], id: "net_result_by_month" }],
      hechos: [
        { ...PACKAGE.hechos[0], id: "resultado_neto_ultimo_cierre", valor: "-1250.50" },
        { ...PACKAGE.hechos[0], id: "flujo_caja_libre_12m", valor: null },
        { ...PACKAGE.hechos[0], id: "base_min", valor: "9800.00" },
        { ...PACKAGE.hechos[0], id: "base_argmin", valor: "3", unidad: "semanas" },
      ],
    });
    expect(mainChart(health)?.id).toBe("net_result_by_month");
    expect(keyFacts(health).map((item) => [item.fact.id, item.detail?.id])).toEqual([
      ["resultado_neto_ultimo_cierre", undefined],
      ["flujo_caja_libre_12m", undefined],
      ["base_min", "base_argmin"],
    ]);
  });
});
