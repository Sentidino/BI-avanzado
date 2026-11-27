import { describe, expect, it } from "vitest";

import type { ReportTable } from "./crm-reports";
import { boxRows, chartsFor, drawable, toNumber } from "./crm-report-charts";

const table = (id: string, filas: ReportTable["filas"], columnas: ReportTable["columnas"] = []): ReportTable => ({ id, titulo: id, columnas, filas });
const box = (nombre: string, n: number, v: [number, number, number, number, number] | null, nameKey = "grupo", countKey = "oportunidades") => ({
  [nameKey]: nombre,
  [countKey]: n,
  minimo: v?.[0] ?? null,
  q1: v?.[1] ?? null,
  mediana: v?.[2] ?? null,
  q3: v?.[3] ?? null,
  maximo: v?.[4] ?? null,
});

/** Intl separa la cifra del símbolo con un espacio de no separación: se compara con espacio normal. */
const plain = (cells: (string | null)[] | undefined) => cells?.map((cell) => cell?.replace(/\s/gu, " ") ?? null);

describe("valores del motor", () => {
  it("pasan a número solo para dibujar y lo que falta sigue faltando", () => {
    expect(toNumber("1234.50")).toBe(1234.5);
    expect(toNumber(30)).toBe(30);
    expect(toNumber(null)).toBeNull();
    expect(toNumber("")).toBeNull();
    expect(toNumber("no es un número")).toBeNull();
    expect(toNumber({ text: "Abrir", href: null })).toBeNull();
  });

  it("una caja sin casos o con algún cuartil desconocido no se dibuja: nunca un cero", () => {
    const rows = boxRows(table("ciclo", [box("Ganadas", 3, [10, 20, 30, 40, 50]), box("Perdidas", 0, null), box("Raras", 2, [1, 2, 3, 4, 5])]), "grupo", "oportunidades");
    expect(rows.map(drawable)).toEqual([true, false, true]);
    expect(rows[1]).toMatchObject({ n: 0, min: null, mediana: null, max: null });
    const partial = boxRows(table("ciclo", [{ grupo: "X", oportunidades: 4, minimo: 1, q1: null, mediana: 2, q3: 3, maximo: 4 }]), "grupo", "oportunidades");
    expect(drawable(partial[0]!)).toBe(false);
  });
});

describe("gráficas de cada informe", () => {
  it("Ganadas y perdidas: diagrama de caja del ciclo con su tabla alternativa", () => {
    const [spec] = chartsFor("ganadas", [table("ciclo", [box("Ganadas", 1, [30, 30, 30, 30, 30]), box("Perdidas", 0, null)])]);
    expect(spec).toMatchObject({ kind: "box", unit: "days" });
    if (spec?.kind !== "box") return;
    expect(spec.rows.filter(drawable)).toHaveLength(1);
    expect(spec.table.columns).toEqual(["Grupo", "Casos", "Mínimo", "Primer cuartil", "Mediana", "Tercer cuartil", "Máximo"]);
    expect(plain(spec.table.rows[0])).toEqual(["Ganadas", "1", "30 días", "30 días", "30 días", "30 días", "30 días"]);
    // Sin casos, «No evaluable»: ni 0 días ni una caja vacía.
    expect(plain(spec.table.rows[1])).toEqual(["Perdidas", "0", "No evaluable", "No evaluable", "No evaluable", "No evaluable", "No evaluable"]);
  });

  it("avisa de que con menos de cinco casos la caja no es concluyente", () => {
    const [few] = chartsFor("ganadas", [table("ciclo", [box("Ganadas", 4, [1, 2, 3, 4, 5])])]);
    expect(few?.description).toContain("menos de cinco casos");
    const [many] = chartsFor("ganadas", [table("ciclo", [box("Ganadas", 40, [1, 2, 3, 4, 5])])]);
    expect(many?.description).not.toContain("menos de cinco casos");
  });

  it("Velocidad: ciclo de las ganadas por ventana", () => {
    const [spec] = chartsFor("velocidad", [table("ciclo", [box("Últimos 12 meses", 2, [30, 30, 30, 30, 30], "ventana", "ganadas"), box("12 meses anteriores", 0, null, "ventana", "ganadas")])]);
    expect(spec).toMatchObject({ kind: "box", unit: "days", id: "ciclo-ventanas" });
    expect(spec?.table.columns[0]).toBe("Ventana");
  });

  it("Previsión de cierre: previsiones frente al objetivo y probabilidad por método", () => {
    const previsiones = table("previsiones", [
      { metodo: "Histórica", prevision: "9500.00", contratado: "2000.00", pendiente: "7500.00", objetivo: "20000.00", cobertura: "0.4750", nota: "x" },
      { metodo: "Odoo", prevision: "6000.00", contratado: "2000.00", pendiente: "4000.00", objetivo: null, cobertura: null, nota: "x" },
    ]);
    const probabilidades = table("probabilidades", [box("Comerciales", 1, [0.5, 0.5, 0.5, 0.5, 0.5], "metodo", "oportunidades")]);
    const [forecast, probability] = chartsFor("cierre", [previsiones, probabilidades]);
    expect(forecast?.kind).toBe("forecast");
    if (forecast?.kind !== "forecast") return;
    // El pendiente lo da el motor: en pantalla no se resta ningún importe.
    expect(forecast.windows[0]).toEqual({ nombre: "Histórica", contratado: "2000.00", ponderado: "7500.00", objetivo: "20000.00", cobertura: "0.4750" });
    // Sin objetivo no hay meta que dibujar.
    expect(forecast.windows[1]).toMatchObject({ objetivo: null, cobertura: null });
    expect(plain(forecast.table.rows[1])).toEqual(["Odoo", "2.000 €", "4.000 €", "6.000 €", "Sin objetivo", "No evaluable"]);
    expect(plain(forecast.table.rows[0])?.[5]).toBe("47,5 %");
    expect(probability).toMatchObject({ kind: "box", unit: "percent" });
    if (probability?.kind !== "box") return;
    expect(plain(probability.table.rows[0])).toEqual(["Comerciales", "1", "50,0 %", "50,0 %", "50,0 %", "50,0 %", "50,0 %"]);
  });

  it("Origen: mapa de calor de día por franja con su tabla", () => {
    const columnas: ReportTable["columnas"] = [
      { id: "dia", label: "Día", kind: "text" },
      { id: "manana", label: "De 8 a 13 h", kind: "int" },
      { id: "tarde", label: "De 16 a 20 h", kind: "int" },
      { id: "total", label: "Total", kind: "int" },
    ];
    const [spec] = chartsFor("origen", [table("cuando_entran", [{ dia: "Lunes", manana: 4, tarde: 0, total: 4 }, { dia: "Martes", manana: 1, tarde: 7, total: 8 }], columnas)]);
    expect(spec?.kind).toBe("heat");
    if (spec?.kind !== "heat") return;
    expect(spec.days).toEqual(["Lunes", "Martes"]);
    expect(spec.slots).toEqual(["De 8 a 13 h", "De 16 a 20 h"]);
    expect(spec.cells).toEqual([[0, 0, 4], [1, 0, 0], [0, 1, 1], [1, 1, 7]]);
    expect(spec.max).toBe(7);
    expect(spec.table.columns).toEqual(["Día", "De 8 a 13 h", "De 16 a 20 h", "Total"]);
    expect(spec.table.rows[1]).toEqual(["Martes", "1", "7", "8"]);
  });

  it("un informe sin gráficas, o un motor que aún no trae la tabla, no pinta nada ni falla", () => {
    expect(chartsFor("direccion", [])).toEqual([]);
    expect(chartsFor("ganadas", [])).toEqual([]);
    expect(chartsFor("cierre", [table("otra", [])])).toEqual([]);
    expect(chartsFor("origen", [table("cuando_entran", [])])).toEqual([]);
    expect(chartsFor("velocidad", [table("ciclo", [])])).toEqual([]);
  });
});
