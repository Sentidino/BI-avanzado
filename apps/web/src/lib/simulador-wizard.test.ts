import { describe, expect, it } from "vitest";

import {
  amountOrNull,
  blankPlan,
  contentSchema,
  GLOSSARY,
  nameless,
  originOf,
  parseCount,
  parsePercent,
  percentInput,
  planContent,
  planMonths,
  resetStepToOdoo,
  STEPS,
  stepOf,
  summarySentences,
  termOf,
  toPlanJson,
  type Origin,
  type PlanContent,
  type Reference,
  type Simulation,
} from "./simulador-wizard";

const plain = (text: string) => text.replace(/ /g, " ");

const base: PlanContent = {
  ...blankPlan({ anio: 2027, mes_inicio: 1, horizonte: 12 }),
  ventas: [{ id: "v_a", nombre: "Servicios", metodo: "importe", importe_mensual: "10000.00", crecimiento_mensual_pct: "0", coste_pct: "40" }],
  puestos: [{ id: "p1", nombre: "Operario", personas: 1, sueldo_bruto_anual: "24000.00", pagas: 12, coste_empresa_pct: "30", desde_mes: 1 }],
  gastos_fijos: [{ id: "g1", nombre: "Alquiler", importe_mensual: "500.00", subida_anual_pct: "0", desde_mes: 1 }],
};

describe("simulador: números escritos a mano", () => {
  it("convierte porcentajes en texto decimal y rechaza lo que no lo es", () => {
    expect(parsePercent("12")).toEqual({ ok: true, value: "12" });
    expect(parsePercent("12,5 %")).toEqual({ ok: true, value: "12.5" });
    expect(parsePercent("-3.25")).toEqual({ ok: true, value: "-3.25" });
    expect(parsePercent("  ")).toEqual({ ok: true, value: null });
    expect(parsePercent("1.2.3")).toMatchObject({ ok: false });
    expect(parsePercent("abc")).toMatchObject({ ok: false, error: "«abc» no es un porcentaje válido. Escribe, por ejemplo, 12 o 12,5." });
  });

  it("acepta solo enteros del mínimo en adelante", () => {
    expect(parseCount("60")).toEqual({ ok: true, value: 60 });
    expect(parseCount("0", 0)).toEqual({ ok: true, value: 0 });
    expect(parseCount("0")).toMatchObject({ ok: false });
    expect(parseCount("1,5")).toMatchObject({ ok: false });
    expect(parseCount("")).toEqual({ ok: true, value: null });
  });

  it("enseña lo guardado como se escribe en español", () => {
    expect(percentInput("12.5000")).toBe("12,5");
    expect(percentInput("30.0000")).toBe("30");
    expect(percentInput("0")).toBe("0");
    expect(percentInput(undefined)).toBe("");
  });

  it("los importes pasan a texto decimal sin coma flotante", () => {
    expect(amountOrNull("1.234,56")).toBe("1234.56");
    expect(amountOrNull("12.000")).toBe("12000.00");
    expect(amountOrNull("1.2.3")).toBeNull();
  });
});

describe("simulador: periodo y borrador", () => {
  it("lista los meses del plan, también cuando cruza de año", () => {
    expect(planMonths({ anio: 2027, mes_inicio: 11, horizonte: 4 })).toEqual(["2027-11", "2027-12", "2028-01", "2028-02"]);
    expect(planMonths({ anio: 2027, mes_inicio: 1, horizonte: 12 })).toHaveLength(12);
  });

  it("manda al motor el plan sin campos vacíos y con los importes como texto", () => {
    const json = toPlanJson({ ...base, ventas: [{ ...base.ventas[0]!, coste_pct: undefined, proveedor: "" }] }) as { ventas: Record<string, unknown>[]; puestos: Record<string, unknown>[] };
    expect(json.ventas[0]).not.toHaveProperty("coste_pct");
    expect(json.ventas[0]).not.toHaveProperty("proveedor");
    expect(json.ventas[0]).toMatchObject({ importe_mensual: "10000.00", crecimiento_mensual_pct: "0" });
    expect(json.puestos[0]).toMatchObject({ personas: 1, sueldo_bruto_anual: "24000.00", pagas: 12 });
    const walk = (value: unknown): void => {
      if (typeof value === "number") expect(Number.isInteger(value)).toBe(true);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    walk(json);
  });

  it("avisa de lo que no tiene nombre antes de calcular", () => {
    expect(nameless(base)).toBeNull();
    expect(nameless({ ...base, ventas: [{ ...base.ventas[0]!, nombre: " " }] })).toBe("Ponle nombre a una línea de ventas.");
    expect(nameless({ ...base, puestos: [{ ...base.puestos[0]!, nombre: "" }] })).toBe("Ponle nombre a un puesto.");
  });

  it("el origen de un elemento es el suyo, el de su bloque o, si no hay, el del usuario", () => {
    const map: Record<string, Origin> = { "ventas.v_a": "odoo", personal: "odoo" };
    expect(originOf(map, "ventas.v_a")).toBe("odoo");
    expect(originOf(map, "puestos.p1", "personal")).toBe("odoo");
    expect(originOf(map, "gastos_fijos.g1", "gastos_fijos")).toBe("usuario");
  });
});

describe("simulador: volver al dato real", () => {
  const real: PlanContent = {
    ...base,
    ventas: [{ id: "v_a", nombre: "Servicios", metodo: "serie", serie: Array(12).fill("8000.00") as string[], crecimiento_mensual_pct: "0", coste_pct: "52", proveedor: "Proveedor Uno" }],
    puestos: [{ id: "plantilla_actual", nombre: "Plantilla actual", personas: 1, sueldo_bruto_anual: "30000.00", pagas: 12, coste_empresa_pct: "0", desde_mes: 1 }],
    caja_inicial: "50500.00",
    dias_cobro: "90.0",
  };
  const ref: Reference = { plan: real, origen: { "ventas.v_a": "odoo", personal: "odoo", gastos_fijos: "odoo", caja_inicial: "odoo", dias_cobro: "sugerido" }, avisos: [], fiable: true, corte: "2026-11-30", resumen: { meses: 12, ventas: {}, ventas_total: "0.00", gastos_fijos: {}, puestos: {} }, proveedores_principales: [] };
  const mine: Record<string, Origin> = { "ventas.v_a": "usuario", "puestos.p1": "usuario" };

  it("el paso de equipo vuelve a los puestos de Odoo y marca su origen", () => {
    const out = resetStepToOdoo(4, base, mine, ref);
    expect(out.plan.puestos.map((p) => p.id)).toEqual(["plantilla_actual"]);
    expect(out.origenes.personal).toBe("odoo");
    expect(out.origenes["puestos.p1"]).toBeUndefined();
    expect(out.plan.ventas).toEqual(base.ventas); // no toca los otros pasos
  });

  it("el paso de ventas restituye las líneas y deja solo los orígenes reales", () => {
    const out = resetStepToOdoo(2, base, mine, ref);
    expect(out.plan.ventas[0]).toMatchObject({ metodo: "serie", coste_pct: "52" });
    expect(out.origenes).toEqual({ "puestos.p1": "usuario", "ventas.v_a": "odoo" });
  });

  it("el paso de costes solo toca las líneas que también existen en Odoo", () => {
    const extra = { ...base, ventas: [...base.ventas, { id: "v_nueva", nombre: "Nueva", metodo: "importe" as const, importe_mensual: "1.00", crecimiento_mensual_pct: "0", coste_pct: "10" }] };
    const out = resetStepToOdoo(3, extra, mine, ref);
    expect(out.plan.ventas[0]).toMatchObject({ coste_pct: "52", proveedor: "Proveedor Uno", importe_mensual: "10000.00" });
    expect(out.plan.ventas[1]).toMatchObject({ coste_pct: "10" });
  });

  it("inversiones vuelve a vacío y cobros y pagos a lo real, con su origen", () => {
    const withInvestment = { ...base, capex: [{ nombre: "Furgoneta", importe: "30000.00", mes: 6, vida_util_meses: 60 }] };
    expect(resetStepToOdoo(6, withInvestment, mine, ref).plan.capex).toEqual([]);
    const out = resetStepToOdoo(7, base, mine, ref);
    expect(out.plan).toMatchObject({ caja_inicial: "50500.00", dias_cobro: "90.0" });
    expect(out.origenes).toMatchObject({ caja_inicial: "odoo", dias_cobro: "sugerido" });
  });
});

describe("simulador: frases del resumen y textos de ayuda", () => {
  const sim = (overrides: Partial<Simulation["indicadores"]> = {}): Simulation => ({
    meses: ["2027-01"],
    pyg_totales: { ventas: "120000.00", coste_ventas: "48000.00", margen_bruto: "72000.00", personal: "31200.00", gastos_fijos: "6000.00", resultado: "26100.00" },
    indicadores: {
      ventas_total: "120000.00",
      resultado_total: "26100.00",
      margen_bruto_pct: "60.00",
      caja_final: "90000.00",
      caja_minima: { importe: "12400.00", mes: "2027-08" },
      meses_en_deficit: [],
      punto_de_equilibrio: { evaluable: true, ventas_mensuales_necesarias: "6200.00", ventas_mensuales_medias: "10000.00" },
      ...overrides,
    },
    alertas: [],
  });

  it("cuenta el plan en cinco frases con cifras del motor", () => {
    const sentences = summarySentences(sim(), 12).map(plain);
    expect(sentences).toEqual([
      "Con este plan ganas 26.100 € en 12 meses.",
      "Vendes 120.000 € y te quedas con un 60 % de margen bruto, antes de pagar equipo y gastos.",
      "El personal cuesta 31.200 € y los gastos fijos 6.000 € en esos 12 meses.",
      expect.stringMatching(/^El mes más justo de caja es .*, con 12\.400 €; no hay meses sin dinero\.$/),
      "Para no perder dinero necesitas vender 6.200 € al mes y vendes 10.000 €.",
    ]);
  });

  it("avisa de pérdidas, de déficit de caja y de un equilibrio que no se puede calcular", () => {
    const bad = summarySentences(sim({ resultado_total: "-5000.00", meses_en_deficit: ["2027-03"], caja_minima: { importe: "-3000.00", mes: "2027-04" }, margen_bruto_pct: null, punto_de_equilibrio: { evaluable: false, motivo: "El plan no tiene ventas." } }), 6).map(plain);
    expect(bad[0]).toBe("Con este plan pierdes 5.000 € en 6 meses.");
    expect(bad[1]).toContain("no hay margen con el que pagar");
    expect(bad[3]).toMatch(/^Ojo con la caja: queda en negativo desde .* y llega a −?3\.000 € en /);
    expect(bad[4]).toBe("No se puede calcular tu punto de equilibrio: El plan no tiene ventas.");
  });

  it("hay siete pasos y un glosario sin repetidos, con ejemplo en cada término", () => {
    expect(STEPS.map((s) => s.id)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(stepOf(4)?.title).toBe("Tu equipo");
    expect(new Set(GLOSSARY.map((t) => t.id)).size).toBe(GLOSSARY.length);
    expect(GLOSSARY.every((t) => t.meaning.length > 20 && t.example.length > 20)).toBe(true);
    expect(termOf("margen")?.term).toBe("Margen bruto");
    expect(termOf("no-existe")).toBeUndefined();
  });
});

describe("simulador: lo que devuelve el motor", () => {
  it("acepta un plan con importes en texto y rechaza uno que llega como número", () => {
    expect(planContent.safeParse(base).success).toBe(true);
    expect(planContent.safeParse({ ...base, caja_inicial: 50500.5 }).success).toBe(false);
  });

  it("acepta un plan sin contenido todavía", () => {
    const parsed = contentSchema.parse({ plan_id: 1, revision: 0, es_mio: true, contenido: null, origenes: {}, pasos: [], coherencia: null });
    expect(parsed.contenido).toBeNull();
  });
});
