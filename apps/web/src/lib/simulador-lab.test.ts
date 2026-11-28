import { describe, expect, it } from "vitest";

import { labSchema, movedIn, NO_LEVERS, resetGroup, signedEuros, toPalancas, totalMoved, whatChanged, type Lab, type LabEvent, type Levers } from "./simulador-lab";

const plain = (text: string) => text.replace(/ /g, " ");

const run = (result: string, minCash = "20000.00", deficit: string[] = []) => ({
  meses: ["2026-12", "2027-01"],
  pyg: { ventas: ["10000.00", "10000.00"], resultado: ["1.00", "2.00"] },
  caja: { caja_final: ["30000.00", minCash] },
  indicadores: {
    ventas_total: "120000.00",
    ebitda_total: "40500.00",
    resultado_total: result,
    caja_inicial: "50500.00",
    caja_final: "90000.00",
    caja_minima: { importe: minCash, mes: "2027-01" },
    meses_en_deficit: deficit,
    punto_de_equilibrio: { evaluable: true, ventas_mensuales_necesarias: "8000.00", ventas_mensuales_medias: "10000.00", margen_de_seguridad: "2000.00" },
  },
  alertas: [],
});

const lab = (effects: { palanca: string; etiqueta: string; efecto_resultado: string; efecto_caja_final: string }[], scenarioResult: string, deficit: string[] = []) => ({
  etiqueta: "SIMULACIÓN — NO REAL",
  empresa: { id: 1, nombre: "Empresa Demo" },
  corte: "2026-11-30",
  avisos: [],
  fiable: true,
  fuera_del_plan: {},
  plan: { anio: 2026, mes_inicio: 12, horizonte: 12, ventas: [{ id: "v_equipos", nombre: "Equipos", proveedor: null }], puestos: [{ id: "plantilla_actual", nombre: "Plantilla actual" }], dias_cobro: "90.0", dias_pago: "90.0" },
  origen: {},
  proveedores_principales: [],
  base: run("40500.00"),
  escenario: run(scenarioResult, deficit.length ? "-3000.00" : "20000.00", deficit),
  diferencias: { ventas: "0.00", resultado: effects.length ? "13800.00" : "0.00", resultado_pct: effects.length ? "34.07" : null, caja_minima: "0.00", caja_final: "0.00" },
  descomposicion: { efectos: effects, total: { resultado: effects.length ? "13800.00" : "0.00", caja_final: "0.00" } },
  sensibilidad: { aviso: "No se suman.", filas: [{ palanca: "volumen_pct", etiqueta: "Volumen de ventas", paso: "10", unidad: "%", bajo: { resultado: "-7200.00", caja_minima: "-1.00" }, alto: null }] },
});

const parse = (value: unknown): Lab => labSchema.parse(value);

describe("simulador: palancas que se envían al motor", () => {
  it("sin mover nada no se envía ninguna palanca", () => {
    expect(toPalancas(NO_LEVERS)).toEqual({});
  });

  it("envía solo lo movido y siempre como texto", () => {
    const levers: Levers = { ...NO_LEVERS, volumen: 10, precio: -2.5, proveedores: 5, proveedoresDesde: 3, personal: 4, gastos: -10, diasCobro: 45, diasPago: 60 };
    expect(toPalancas(levers)).toEqual({
      volumen_pct: "10.0000",
      precio_pct: "-2.5000",
      proveedores: [{ pct: "5.0000", desde_mes: 3 }],
      personal_pct: "4.0000",
      gastos_fijos_pct: "-10.0000",
      dias_cobro: "45.0",
      dias_pago: "60.0",
    });
  });

  it("los sucesos viajan con importes y porcentajes en texto y nunca con decimales sueltos", () => {
    const events: LabEvent[] = [
      { id: "a", tipo: "perdida_ventas", linea: "v_equipos", pct: 50, desde_mes: 4 },
      { id: "b", tipo: "gasto_unico", nombre: "  Reparación ", importe: 1234.5, mes: 2 },
      { id: "c", tipo: "capex", nombre: "Furgoneta", importe: 30000, mes: 6, vida_util_meses: 60 },
      { id: "d", tipo: "prestamo", nombre: "", importe: 50000, mes: 1, interes_pct: 4.5, plazo_meses: 60 },
      { id: "e", tipo: "puesto_nuevo", nombre: "Comercial", personas: 2, sueldo: 28000, mes: 3 },
      { id: "f", tipo: "baja_puesto", puesto: "plantilla_actual", mes: 5 },
    ];
    const body = toPalancas({ ...NO_LEVERS, sucesos: events }) as { sucesos: Record<string, unknown>[] };
    expect(body.sucesos[0]).toMatchObject({ tipo: "perdida_ventas", linea: "v_equipos", pct: "50.0000", desde_mes: 4 });
    expect(body.sucesos[1]).toMatchObject({ nombre: "Reparación", importe: "1234.50" });
    expect(body.sucesos[2]).toEqual({ tipo: "capex", item: { nombre: "Furgoneta", importe: "30000.00", mes: 6, vida_util_meses: 60 } });
    expect(body.sucesos[3]).toMatchObject({ tipo: "prestamo", item: { nombre: "Préstamo", importe: "50000.00", mes_disposicion: 1, tipo_interes_pct: "4.5000", plazo_meses: 60 } });
    expect(body.sucesos[4]).toMatchObject({ tipo: "puesto_nuevo", puesto: { nombre: "Comercial", personas: 2, sueldo_bruto_anual: "28000.00", pagas: 12, desde_mes: 3 } });
    expect(body.sucesos[5]).toEqual({ tipo: "baja_puesto", puesto: "plantilla_actual", desde_mes: 5 });
    // Ningún número no entero en todo lo que se envía: los importes no pasan por coma flotante.
    const walk = (value: unknown): void => {
      if (typeof value === "number") expect(Number.isInteger(value)).toBe(true);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    walk(body);
  });

  it("cuenta lo movido por grupo y restablece un grupo sin tocar los demás", () => {
    const team: LabEvent = { id: "t", tipo: "puesto_nuevo", nombre: "Comercial", personas: 1, sueldo: 28000, mes: 2 };
    const loss: LabEvent = { id: "p", tipo: "gasto_unico", nombre: "", importe: 100, mes: 2 };
    const levers: Levers = { ...NO_LEVERS, volumen: 5, proveedores: 3, diasCobro: 30, sucesos: [team, loss] };
    expect(movedIn("ventas", levers)).toBe(1);
    expect(movedIn("costes", levers)).toBe(1);
    expect(movedIn("equipo", levers)).toBe(1);
    expect(movedIn("cobros", levers)).toBe(1);
    expect(movedIn("sucesos", levers)).toBe(1);
    expect(totalMoved(levers)).toBe(5);
    const after = resetGroup("equipo", levers);
    expect(after.sucesos).toEqual([loss]);
    expect(after.volumen).toBe(5);
    expect(resetGroup("cobros", levers).diasCobro).toBeNull();
    expect(totalMoved(resetGroup("ventas", resetGroup("costes", levers)))).toBe(3);
  });
});

describe("simulador: lectura de lo que devuelve el motor", () => {
  it("da el signo explícito a las diferencias", () => {
    expect(plain(signedEuros("12000.00"))).toBe("+12.000 €");
    expect(plain(signedEuros("-3000.00"))).toBe("−3.000 €");
    expect(plain(signedEuros("0.00"))).toBe("0 €");
  });

  it("acepta la respuesta del motor y rechaza un importe que no sea texto", () => {
    expect(parse(lab([], "40500.00")).empresa.id).toBe(1);
    const broken = { ...lab([], "40500.00"), diferencias: { ...lab([], "40500.00").diferencias, resultado: 13800.5 } };
    expect(labSchema.safeParse(broken).success).toBe(false);
  });

  it("sin palancas dice que el escenario es el plan", () => {
    expect(whatChanged(parse(lab([], "40500.00")))).toEqual(["Todavía no has movido ninguna palanca: el escenario es igual que el plan."]);
  });

  it("cuenta con cifras del motor lo que aporta y lo que resta cada palanca", () => {
    const effects = [
      { palanca: "precio", etiqueta: "Precio de venta", efecto_resultado: "38000.00", efecto_caja_final: "38000.00" },
      { palanca: "suceso_1", etiqueta: "Pierdo ventas", efecto_resultado: "-24200.00", efecto_caja_final: "-24200.00" },
    ];
    const sentences = whatChanged(parse(lab(effects, "54300.00"))).map(plain);
    expect(sentences[0]).toBe("El resultado del periodo pasa de 40.500 € a 54.300 €: 13.800 € más que el plan.");
    expect(sentences[1]).toBe("«Precio de venta» aporta 38.000 € y «Pierdo ventas» resta 24.200 €.");
    expect(sentences[2]).toContain("no hay meses en déficit");
  });

  it("avisa del déficit con el primer mes en que ocurre", () => {
    const effects = [{ palanca: "volumen", etiqueta: "Volumen de ventas", efecto_resultado: "-5000.00", efecto_caja_final: "-5000.00" }];
    const sentences = whatChanged(parse(lab(effects, "35500.00", ["2027-01"]))).map(plain);
    expect(sentences[2]).toMatch(/La caja queda en negativo desde .* y llega a −?3\.000 €/);
  });
});
