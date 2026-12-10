import { describe, expect, it } from "vitest";

import { formatFact, formatValue, formatWeek, PENDING } from "./af2-format";

/** Intl separa el símbolo con un espacio que no rompe: se normaliza para comparar. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

describe("formato de los valores de AF2", () => {
  it("cada unidad con su formato es-ES", () => {
    expect(plain(formatValue("160000.00", "moneda"))).toBe("160.000,00 €");
    expect(plain(formatValue("-60000.00", "moneda"))).toMatch(/^[−-]60\.000,00 €$/);
    expect(plain(formatValue("43.64", "porcentaje"))).toMatch(/^43,6\d? %$/);
    expect(formatValue("1", "semanas")).toBe("1 semana");
    expect(formatValue("4", "semanas")).toBe("4 semanas");
    expect(formatValue("16", "dias")).toBe("16 días");
    expect(formatValue("2.50", "veces")).toBe("2,5 veces");
    expect(formatWeek("8")).toBe("Semana 8");
  });

  it("sin dato no hay cero", () => {
    expect(formatValue(null, "moneda")).toBe(PENDING);
    expect(formatWeek(null)).toBe(PENDING);
    expect(plain(formatValue("0.00", "moneda"))).toBe("0,00 €");
  });

  it("un hecho que señala una semana se lee como semana, y uno que las cuenta, como cantidad", () => {
    expect(formatFact({ id: "base_argmin", valor: "8", unidad: "semanas" })).toBe("Semana 8");
    expect(formatFact({ id: "downside_primera_caja_negativa", valor: "5", unidad: "semanas" })).toBe("Semana 5");
    expect(formatFact({ id: "base_recuperacion", valor: null, unidad: "semanas" })).toBe(PENDING);
    expect(formatFact({ id: "base_semanas_bajo_reserva", valor: "3", unidad: "semanas" })).toBe("3 semanas");
    expect(plain(formatFact({ id: "base_min", valor: "-60000.00", unidad: "moneda" }))).toMatch(/60\.000,00 €$/);
  });
});
