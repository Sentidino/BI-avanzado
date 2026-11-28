import { describe, expect, it } from "vitest";

import { NO_LEVERS, toPalancas, type Levers } from "@/lib/simulador-lab";
import {
  checkMargin,
  checkName,
  compareRows,
  compareSchema,
  deficitText,
  fromPalancas,
  leversSummary,
  rawSummary,
  scenarioListSchema,
  type Compare,
} from "@/lib/simulador-scenarios";

const months = ["2027-01", "2027-02", "2027-03", "2027-04"];

const indicators = (result: string, cash: string, deficit: string[] = []) => ({
  ventas_total: "100000.00",
  ebitda_total: "20000.00",
  resultado_total: result,
  caja_inicial: "5000.00",
  caja_final: cash,
  caja_minima: { importe: cash, mes: "2027-04" },
  meses_en_deficit: deficit,
  punto_de_equilibrio: { evaluable: false, motivo: "x" },
});

/** Lo que el motor guarda y devuelve: con todos los campos y los importes en texto. */
const stored = (levers: Levers): Record<string, unknown> => {
  const sent = toPalancas(levers) as Record<string, unknown>;
  return {
    volumen_pct: "0.0000",
    precio_pct: "0.0000",
    personal_pct: "0.0000",
    gastos_fijos_pct: "0.0000",
    dias_cobro: null,
    dias_pago: null,
    proveedores: [],
    sucesos: [],
    ...sent,
  };
};

describe("fromPalancas", () => {
  it("sin tocar nada devuelve las palancas en reposo", () => {
    expect(fromPalancas({})).toEqual(NO_LEVERS);
    expect(fromPalancas(stored(NO_LEVERS))).toEqual(NO_LEVERS);
  });

  it("recupera lo que se movió, con los importes en texto decimal del motor", () => {
    const levers: Levers = { ...NO_LEVERS, volumen: -10, precio: 5.5, proveedores: 8, proveedoresDesde: 3, personal: 2, gastos: -4, diasCobro: 45, diasPago: 30 };
    expect(fromPalancas(stored(levers))).toEqual(levers);
  });

  it("ida y vuelta de todos los tipos de suceso", () => {
    const levers: Levers = {
      ...NO_LEVERS,
      sucesos: [
        { id: "a", tipo: "perdida_ventas", linea: "v_a", pct: 20, desde_mes: 2 },
        { id: "b", tipo: "gasto_unico", nombre: "Reforma", importe: 1500.5, mes: 3 },
        { id: "c", tipo: "capex", nombre: "Furgoneta", importe: 24000, mes: 2, vida_util_meses: 60 },
        { id: "d", tipo: "prestamo", nombre: "ICO", importe: 30000, mes: 1, interes_pct: 4.5, plazo_meses: 48 },
        { id: "e", tipo: "puesto_nuevo", nombre: "Comercial", personas: 2, sueldo: 28000, mes: 3 },
        { id: "f", tipo: "baja_puesto", puesto: "p_1", mes: 4 },
      ],
    };
    // Los puestos nuevos y los sucesos se guardan con la forma del motor (`item`, `puesto`).
    const back = fromPalancas(stored(levers));
    expect(back).not.toBeNull();
    // Los identificadores de pantalla se regeneran; el resto debe coincidir.
    const withoutId = (events: Levers["sucesos"]) => events.map((event) => ({ ...event, id: "" }));
    expect(withoutId(back?.sucesos ?? [])).toEqual(withoutId(levers.sucesos));
    expect(new Set(back?.sucesos.map((e) => e.id)).size).toBe(6);
    // Y lo que se vuelve a enviar al motor es lo mismo que se guardó (salvo el identificador del
    // puesto nuevo, que se regenera junto con el de pantalla).
    const strip = (levers: Levers) =>
      (toPalancas(levers).sucesos as { puesto?: unknown }[]).map((event) => {
        const position = event.puesto && typeof event.puesto === "object" ? { ...(event.puesto as Record<string, unknown>), id: undefined } : event.puesto;
        return { ...event, ...(position === undefined ? {} : { puesto: position }) };
      });
    expect(strip(back as Levers)).toEqual(strip(levers));
  });

  it("no abre lo que la pantalla no sabe mostrar", () => {
    expect(fromPalancas({ proveedores: [{ proveedor: "Acme", pct: "10", desde_mes: 1 }] })).toBeNull();
    expect(fromPalancas({ proveedores: [{ pct: "10", desde_mes: 1 }, { pct: "5", desde_mes: 2 }] })).toBeNull();
    expect(fromPalancas({ volumen_pct: "mucho" })).toBeNull();
    expect(fromPalancas({ sucesos: [{ tipo: "otro" }] })).toBeNull();
    expect(fromPalancas({ sucesos: [{ tipo: "gasto_unico", nombre: "x", importe: "no", mes: 1 }] })).toBeNull();
  });
});

describe("resúmenes", () => {
  it("cuenta con palabras lo que se movió, con signo", () => {
    const text = leversSummary({ ...NO_LEVERS, volumen: -10, precio: 5, diasCobro: 45, sucesos: [{ id: "a", tipo: "baja_puesto", puesto: "p", mes: 1 }] }, months);
    expect(text).toContain("Volumen −10,0 %");
    expect(text).toContain("Precio +5,0 %");
    expect(text).toContain("Cobro a 45 días");
    expect(text).toContain("1 suceso");
  });

  it("el escenario base dice que es el plan", () => {
    expect(leversSummary(NO_LEVERS)).toMatch(/plan tal cual/);
    expect(rawSummary({})).toMatch(/plan tal cual/);
  });

  it("nombra el mes de las subidas de proveedores y pluraliza los sucesos", () => {
    const events = [1, 2].map((n) => ({ id: String(n), tipo: "baja_puesto" as const, puesto: "p", mes: n }));
    const text = leversSummary({ ...NO_LEVERS, proveedores: 8, proveedoresDesde: 3, sucesos: events }, months);
    expect(text).toMatch(/Proveedores \+8,0 % desde/);
    expect(text).toContain("2 sucesos");
  });

  it("los escenarios que no se pueden mostrar lo dicen", () => {
    expect(rawSummary({ proveedores: [{ proveedor: "Acme", pct: "10", desde_mes: 1 }] })).toMatch(/no se pueden mostrar/);
  });
});

describe("comparación", () => {
  const compare: Compare = {
    plan_id: 1,
    etiqueta: "SIMULACIÓN — NO REAL",
    columnas: [
      { id: 1, nombre: "Base", palancas: {}, vigente: true, indicadores: indicators("26100.00", "9000.00"), diferencias: null },
      {
        id: 2,
        nombre: "Prudente",
        palancas: {},
        vigente: false,
        indicadores: indicators("20700.00", "4000.00", ["2027-03", "2027-04"]),
        diferencias: { ventas: "-10000.00", resultado: "-5400.00", resultado_pct: "-20.69", caja_minima: "-5000.00", caja_final: "-5000.00" },
      },
    ],
  };

  it("cada fila trae las cifras y las diferencias tal como las dio el motor", () => {
    const rows = compareRows(compare);
    expect(rows.map((r) => r.id)).toEqual(["ventas", "resultado", "caja_minima", "caja_final"]);
    const result = rows.find((r) => r.id === "resultado");
    expect(result?.cells).toEqual([
      { value: "26100.00", diff: null, diffPct: null },
      { value: "20700.00", diff: "-5400.00", diffPct: "-20.69" },
    ]);
    // El porcentaje solo acompaña al resultado.
    expect(rows.find((r) => r.id === "ventas")?.cells[1]).toEqual({ value: "100000.00", diff: "-10000.00", diffPct: null });
    expect(rows.find((r) => r.id === "caja_final")?.cells[1]?.diff).toBe("-5000.00");
  });

  it("los meses sin caja se dicen con palabras", () => {
    expect(deficitText(compare.columnas[0] as never)).toBe("Ninguno");
    expect(deficitText(compare.columnas[1] as never)).toMatch(/^2 meses, desde /);
  });

  it("valida la forma que devuelve el motor y rechaza la que no", () => {
    expect(compareSchema.safeParse(compare).success).toBe(true);
    expect(compareSchema.safeParse({ ...compare, columnas: [{ ...compare.columnas[0], indicadores: { ...compare.columnas[0]?.indicadores, resultado_total: 26100 } }] }).success).toBe(false);
  });

  it("lee la lista de escenarios con su vigencia", () => {
    const list = { etiqueta: "x", maximo: 20, es_mio: true, con_contenido: true, escenarios: [{ id: 1, plan_id: 1, nombre: "Base", palancas: {}, resultado_guardado: indicators("26100.00", "9000.00"), vigente: false, creado: "2026-11-28T10:00:00+00:00", creado_por: null }] };
    expect(scenarioListSchema.parse(list).escenarios[0]?.vigente).toBe(false);
  });
});

describe("validación de lo que se escribe", () => {
  it("el nombre es obligatorio y tiene tope", () => {
    expect(checkName("   ")).toMatch(/nombre/);
    expect(checkName("Subida de precios")).toBeNull();
    expect(checkName("a".repeat(80))).toBeNull();
    expect(checkName("a".repeat(81))).toMatch(/demasiado largo/);
    // Los espacios repetidos no cuentan: el motor los junta.
    expect(checkName(`${"a ".repeat(40)}`)).toBeNull();
  });

  it("el margen va de 1 a 50, con coma o con punto", () => {
    expect(checkMargin("10")).toEqual({ value: 10 });
    expect(checkMargin("12,5")).toEqual({ value: 12.5 });
    expect(checkMargin("1")).toEqual({ value: 1 });
    expect(checkMargin("50")).toEqual({ value: 50 });
    for (const bad of ["", "0", "0,5", "51", "mucho", "-5"]) expect(checkMargin(bad)).toHaveProperty("error");
  });
});
