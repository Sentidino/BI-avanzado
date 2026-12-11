import { describe, expect, it } from "vitest";

import { calcAnswer, explainAnswer, openingMessage, parseAmount, scenarioAnswer, weekValue, weeks } from "./af2-conversation";
import type { Explanation } from "./af2-explanation";
import { packageSchema, type Af2Package } from "./af2-package";

const PACKAGE = {
  run_id: "5f0c2f6e-6a7b-4a8e-9f0a-1b2c3d4e5f60",
  plantilla: "weekly_liquidity",
  version_plantilla: "1",
  informe: "I05",
  estado: "partial",
  perimetro: { tipo: "company", empresa_id: 1, empresa: "Empresa Demo" },
  corte: "2026-12-10",
  moneda: "EUR",
  sincronizado: "2026-12-10T07:30:00+00:00",
  parametros: {},
  periodo_comparable: null,
  fuentes: ["Odoo: saldo contable de caja y bancos"],
  conciliacion: "no_medida",
  supuestos_version: "base",
  hechos: [
    { id: "caja_utilizable", etiqueta: "Caja utilizable al corte", valor: "20000.00", unidad: "moneda", naturaleza: "observado", fecha: "2026-12-10", comparacion: null, cobertura: null, evidencias: ["saldo_bancos"] },
    { id: "base_min", etiqueta: "Menor colchón sobre la reserva (base)", valor: "-130000.00", unidad: "moneda", naturaleza: "estimado", fecha: "2026-12-17", comparacion: null, cobertura: null, evidencias: ["calendario"] },
    { id: "base_argmin", etiqueta: "Semana del menor colchón (base)", valor: "1", unidad: "semanas", naturaleza: "estimado", fecha: "2026-12-17", comparacion: null, cobertura: null, evidencias: ["calendario"] },
    { id: "linea_disponible", etiqueta: "Línea de crédito disponible", valor: null, unidad: "moneda", naturaleza: "observado", fecha: "2026-12-10", comparacion: null, cobertura: null, evidencias: [] },
  ],
  series: [
    { id: "holgura_base", etiqueta: "Colchón sobre la reserva (base)", grano: "semana", eje: "Semana", unidad: "moneda", escenario: "base", puntos: [{ x: "2026-12-17", etiqueta: "Semana 1", valor: "-130000.00", estado: "previsto" }] },
  ],
  graficas: [{ id: "headroom_by_week", tipo: "lineas", titulo: "Colchón semanal sobre la reserva", series: ["holgura_base"], umbral: "0.00", umbral_etiqueta: "Reserva operativa cubierta" }],
  evidencias: [
    { id: "saldo_bancos", tipo: "consulta", etiqueta: "Saldo contable de caja y bancos", referencia: {} },
    { id: "calendario", tipo: "consulta", etiqueta: "Cobros y pagos previstos", referencia: {} },
  ],
  limitaciones: [{ codigo: "sin_lineas_de_credito", mensaje: "Faltan las líneas de crédito: se da la caja antes de financiación.", afecta: ["linea_disponible"], detalle: null }],
  huella: "a".repeat(64),
  creado: "2026-12-10T08:00:00+00:00",
};

const pkg: Af2Package = packageSchema.parse(PACKAGE);

const explanation: Explanation = {
  fuente: "ia",
  aviso: null,
  estado: "partial",
  grafica: "headroom_by_week",
  afirmaciones: [
    { seccion: "answer", tipo: "estimado", texto: "El colchón baja de la reserva en la Semana 1.", fact_ids: ["base_min"], evidence_ids: [], veredicto: "pass", motivo: null },
    { seccion: "fact", tipo: "estimado", texto: "El menor colchón es −130.000,00 €.", fact_ids: ["base_min"], evidence_ids: ["calendario"], veredicto: "pass", motivo: null },
    { seccion: "fact", tipo: "estimado", texto: "Dato que no pasó la revisión.", fact_ids: [], evidence_ids: [], veredicto: "revise", motivo: "Falta matiz." },
  ],
};

describe("semanas del análisis", () => {
  it("lista las semanas de la serie base, en orden", () => {
    const list = weeks(pkg);
    expect(list.map((item) => item.label)).toEqual(["Semana 1"]);
    expect(list[0]?.date).toBe("2026-12-17");
  });

  it("un valor que el paquete no trae es pendiente, nunca cero", () => {
    expect(weekValue(pkg, 0)).toMatch(/^−130\.000,00\s€$/);
    expect(weekValue(pkg, 0, "caja_base")).toBe("Pendiente");
    expect(weekValue(pkg, 9)).toBe("Pendiente");
  });
});

describe("respuestas de la conversación", () => {
  it("«Enséñame el cálculo» de una semana da sus valores y dice lo que no viene en el paquete", () => {
    const answer = calcAnswer(pkg, weeks(pkg)[0]!, 1);
    expect(answer.text).toContain("Semana 1");
    expect(answer.text).toContain("La reserva y la línea de cada semana no vienen en el paquete");
    expect(answer.rows).toEqual([
      { label: "Caja antes de financiación", value: "Pendiente" },
      { label: "Colchón sobre la reserva", value: expect.stringMatching(/^−130\.000,00\s€$/) },
    ]);
  });

  it("«Enséñame el cálculo» sin semana resume los hechos con su naturaleza y sus fuentes", () => {
    const answer = calcAnswer(pkg, null, 2);
    expect(answer.text).toContain("Fuentes: Saldo contable de caja y bancos; Cobros y pagos previstos.");
    const labels = answer.rows!.map((row) => row.label);
    expect(labels).toContain("Caja utilizable al corte");
    expect(answer.rows!.find((row) => row.label === "Caja utilizable al corte")?.value).toMatch(/Dato real$/);
  });

  it("«Explícame el cambio» sin explicación guardada dice cómo conseguirla, sin inventarla", () => {
    const answer = explainAnswer(pkg, null, 3);
    expect(answer.text).toContain("Explicar con IA");
    expect(answer.rows).toBeUndefined();
  });

  it("«Explícame el cambio» enseña la respuesta y los datos que pasaron la revisión, no los demás", () => {
    const answer = explainAnswer(pkg, explanation, 4);
    expect(answer.text.startsWith("El colchón baja de la reserva en la Semana 1.")).toBe(true);
    expect(answer.text).toContain("Explicación verificada cifra a cifra.");
    expect(answer.rows).toEqual([{ label: "Dato 1", value: "El menor colchón es −130.000,00 €." }]);
  });

  it("«Probar otro escenario» dice que el adverso llega con el simulador y no inventa uno", () => {
    const answer = scenarioAnswer(5);
    expect(answer.text).toContain("AF2-08");
    expect(answer.text).toContain("supuestos");
    expect(answer.rows).toBeUndefined();
  });

  it("el mensaje de apertura dice el corte y la empresa", () => {
    const opening = openingMessage(pkg, null, 0);
    expect(opening.text).toContain("Empresa Demo");
    expect(opening.text).toContain("Explicar con IA");
  });
});

describe("importe que escribe la persona", () => {
  it("entiende el formato español y el de punto decimal, y rechaza lo que no es un importe", () => {
    expect(parseAmount("40.000,50")).toBe("40000.50");
    expect(parseAmount("40000")).toBe("40000.00");
    expect(parseAmount("40000.5")).toBe("40000.50");
    expect(parseAmount("12,3")).toBe("12.30");
    expect(parseAmount(" 1.250 ")).toBe("1250.00");
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("1.2.3")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("")).toBeNull();
  });
});
