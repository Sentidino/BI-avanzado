import { describe, expect, it } from "vitest";

import { budgetSchema, budgetSheets, cutOptions, gapText, monthEnd, variancesSchema, verdict, type Variances } from "./simulador-budget";

const fig = (v: number, c: number, p: number, g: number) => ({
  ventas: v.toFixed(2),
  coste_ventas: c.toFixed(2),
  margen_bruto: (v - c).toFixed(2),
  personal: p.toFixed(2),
  gastos: g.toFixed(2),
  ebitda: (v - c - p - g).toFixed(2),
});

const gap = (budget: string, real: string, deviation: string, pct: string | null, favorable: boolean | null) => ({ presupuesto: budget, real, desviacion: deviation, desviacion_pct: pct, favorable });

/** Lo que devuelve el motor con dos meses cerrados de tres (cifras del libro de prueba del motor). */
const variances: Variances = variancesSchema.parse({
  etiqueta: "SIMULACIÓN — NO REAL",
  plan_id: 7,
  empresa: { id: 1, nombre: "Empresa Demo" },
  corte: "2027-02-28",
  meses_totales: 3,
  meses_cerrados: 2,
  ultimo_mes_cerrado: "2027-02",
  no_se_compara: "No se comparan las amortizaciones, los intereses, el impuesto ni la caja.",
  sin_datos: false,
  motivo: null,
  bloques: [
    { clave: "ventas", etiqueta: "Ventas", sentido: "mas_es_mejor", meses: [{ mes: "2027-01", ...gap("10000.00", "10000.00", "0.00", "0.00", null) }, { mes: "2027-02", ...gap("10000.00", "9000.00", "-1000.00", "-10.00", false) }], acumulado: gap("20000.00", "19000.00", "-1000.00", "-5.00", false) },
    { clave: "personal", etiqueta: "Personal", sentido: "menos_es_mejor", meses: [{ mes: "2027-01", ...gap("2600.00", "2000.00", "-600.00", "-23.08", true) }, { mes: "2027-02", ...gap("2600.00", "2000.00", "-600.00", "-23.08", true) }], acumulado: gap("5200.00", "4000.00", "-1200.00", "-23.08", true) },
    { clave: "ebitda", etiqueta: "Resultado de explotación antes de amortizaciones", sentido: "mas_es_mejor", meses: [{ mes: "2027-01", ...gap("2900.00", "3400.00", "500.00", "17.24", true) }, { mes: "2027-02", ...gap("2900.00", "2400.00", "-500.00", "-17.24", false) }], acumulado: gap("5800.00", "5800.00", "0.00", "0.00", null) },
  ],
  frases: ["Hasta febrero de 2027 han terminado 2 de 3 meses del presupuesto.", "Ventas: llevas 19.000,00 € y el presupuesto era 20.000,00 €: 1.000,00 € por debajo (5,0 %), en tu contra."],
  avisos: ["Odoo no tiene apuntes publicados de febrero de 2027: se enseña como cero real."],
  prevision_actualizada: {
    meses: [
      { mes: "2027-01", origen: "real", ...fig(10000, 4000, 2000, 600) },
      { mes: "2027-02", origen: "real", ...fig(9000, 4000, 2000, 600) },
      { mes: "2027-03", origen: "presupuesto", ...fig(10000, 4000, 2600, 500) },
    ],
    totales: { presupuesto: fig(30000, 12000, 7800, 1500), prevision: fig(29000, 12000, 6600, 1700), diferencia: fig(-1000, 0, -1200, 200) },
    nota: "Lo real hasta el último mes cerrado y el presupuesto para el resto.",
  },
});

describe("formas del motor", () => {
  it("lee un presupuesto aprobado y uno que aún no lo es", () => {
    expect(budgetSchema.parse({ aprobado: false, etiqueta: "SIMULACIÓN — NO REAL" })).toEqual({ aprobado: false, etiqueta: "SIMULACIÓN — NO REAL" });
    const approved = budgetSchema.parse({
      aprobado: true,
      etiqueta: "SIMULACIÓN — NO REAL",
      aprobado_en: "2026-11-28T10:00:00+00:00",
      aprobado_por: null,
      empresa: { id: 1, nombre: null },
      periodo: { anio: 2027, mes_inicio: 1, horizonte: 12 },
      meses: ["2027-01"],
      mensual: { ventas: ["10000.00"] },
      totales: { ventas: "10000.00" },
    });
    expect(approved.aprobado && approved.periodo.horizonte).toBe(12);
  });

  it("rechaza un importe que no sea texto decimal", () => {
    expect(budgetSchema.safeParse({ aprobado: true, etiqueta: "x", aprobado_en: "x", aprobado_por: null, empresa: { id: 1, nombre: null }, periodo: { anio: 2027, mes_inicio: 1, horizonte: 12 }, meses: [], mensual: { ventas: [10000.5] }, totales: {} }).success).toBe(false);
    expect(variancesSchema.safeParse({ ...variances, bloques: [{ ...variances.bloques[0], acumulado: { ...variances.bloques[0]?.acumulado, real: 19000 } }] }).success).toBe(false);
  });

  it("lee la respuesta sin meses cerrados", () => {
    const empty = variancesSchema.parse({ ...variances, sin_datos: true, motivo: "Todavía no ha terminado ningún mes del presupuesto.", bloques: [], frases: [], avisos: [], prevision_actualizada: null, meses_cerrados: 0, ultimo_mes_cerrado: null });
    expect(empty.sin_datos).toBe(true);
  });
});

describe("lectura", () => {
  it("dice la desviación con signo y la valoración con palabras", () => {
    const [sales, staff, result] = variances.bloques;
    if (!sales || !staff || !result) throw new Error("faltan bloques en el ejemplo");
    const plain = (text: string) => text.replace(/\u00a0/g, " ");
    expect(plain(gapText(sales.acumulado))).toBe("\u22121.000 € (\u22125,0 %)");
    expect(plain(gapText(staff.acumulado))).toContain("\u22121.200 €");
    expect(plain(gapText({ ...result.acumulado, desviacion: "500.00", desviacion_pct: "8.62" }))).toBe("+500 € (+8,6 %)");
    expect(plain(gapText({ presupuesto: "0.00", real: "100.00", desviacion: "100.00", desviacion_pct: null, favorable: true }))).toBe("+100 €");
    expect(verdict(sales.acumulado)).toBe("En tu contra");
    expect(verdict(staff.acumulado)).toBe("A tu favor");
    expect(verdict(result.acumulado)).toBe("Justo lo presupuestado");
  });

  it("calcula el último día de cada mes, también en bisiesto y en diciembre", () => {
    expect(monthEnd("2027-01")).toBe("2027-01-31");
    expect(monthEnd("2027-02")).toBe("2027-02-28");
    expect(monthEnd("2028-02")).toBe("2028-02-29");
    expect(monthEnd("2027-04")).toBe("2027-04-30");
    expect(monthEnd("2027-12")).toBe("2027-12-31");
  });

  it("ofrece como corte solo los meses que ya han terminado", () => {
    const months = ["2027-01", "2027-02", "2027-03", "2027-04"];
    expect(cutOptions(months, "2027-03-15")).toEqual([{ month: "2027-01", cut: "2027-01-31" }, { month: "2027-02", cut: "2027-02-28" }]);
    expect(cutOptions(months, "2027-03-31").map((o) => o.month)).toEqual(["2027-01", "2027-02", "2027-03"]);
    expect(cutOptions(months, "2026-12-31")).toEqual([]);
  });
});

describe("hojas de Excel", () => {
  const sheets = budgetSheets(variances);

  it("saca resumen, mes a mes, previsión y notas con las cifras del motor", () => {
    expect(sheets.map((s) => s.name)).toEqual(["Resumen", "Mes a mes", "Previsión actualizada", "Notas"]);
    expect(sheets[0]?.rows[1]).toEqual(["Personal", "5200.00", "4000.00", "-1200.00", "-23.08", "A tu favor"]);
    expect(sheets[0]?.rows[2]?.[5]).toBe("Justo lo presupuestado");
  });

  it("el mes a mes tiene una fila por bloque y mes, con el real y la desviación del motor", () => {
    const monthly = sheets[1];
    expect(monthly?.rows).toHaveLength(6);
    expect(monthly?.rows[1]).toEqual(["feb 27", "Ventas", "10000.00", "9000.00", "-1000.00", "-10.00", "En tu contra"]);
  });

  it("la previsión trae sus meses con el origen y sus tres totales", () => {
    const forecast = sheets[2];
    expect(forecast?.rows.map((r) => r[1])).toEqual(["Real", "Real", "Presupuesto", "", "", ""]);
    expect(forecast?.rows.at(-1)?.slice(0, 2)).toEqual(["Diferencia", ""]);
    expect(forecast?.rows.at(-1)?.[7]).toBe(variances.prevision_actualizada?.totales.diferencia.ebitda);
    expect(forecast?.rows[3]?.[0]).toBe("Total del presupuesto");
  });

  it("las notas llevan las frases, los avisos y lo que no se compara", () => {
    const notes = sheets[3]?.rows.map((r) => r[0]);
    expect(notes).toContain(variances.frases[1]);
    expect(notes).toContain(variances.avisos[0]);
    expect(notes).toContain(variances.no_se_compara);
    expect(notes).toContain(variances.prevision_actualizada?.nota);
  });

  it("sin meses cerrados solo sale la hoja de notas con el motivo", () => {
    const only = budgetSheets({ ...variances, sin_datos: true, motivo: "Todavía no ha terminado ningún mes.", bloques: [], frases: [], avisos: [], prevision_actualizada: null });
    expect(only.map((s) => s.name)).toEqual(["Notas"]);
    expect(only[0]?.rows[0]).toEqual(["Todavía no ha terminado ningún mes."]);
  });
});
