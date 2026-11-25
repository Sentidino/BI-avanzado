import { describe, expect, it } from "vitest";

import { checkDealMap, dealMapSchema, emptyDealMap } from "./crm-decision-check";

const TODAY = "2026-11-25";

describe("dealMapSchema", () => {
  it("un mapa vacío es válido y deja los textos en null", () => {
    const map = dealMapSchema.parse(emptyDealMap());
    expect(map.papeles.aprueba).toEqual({ persona: null, estado: "pendiente", fuente: null, fecha_confirmacion: null });
    expect(checkDealMap(map, TODAY)).toEqual([]);
  });
  it("rechaza estados y fechas que no existen y claves de más", () => {
    const base = emptyDealMap();
    expect(dealMapSchema.safeParse({ ...base, necesidad_estado: "seguro" }).success).toBe(false);
    expect(dealMapSchema.safeParse({ ...base, compromiso_cliente_fecha: "mañana" }).success).toBe(false);
    expect(dealMapSchema.safeParse({ ...base, importe: "1" }).success).toBe(false);
  });
});

describe("checkDealMap", () => {
  it("confirmar exige persona y fuente: el cargo solo no acredita", () => {
    const input = emptyDealMap();
    input.papeles.aprueba = { persona: "", estado: "confirmado", fuente: "", fecha_confirmacion: "" };
    const errors = checkDealMap(dealMapSchema.parse(input), TODAY);
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain("quién autoriza el gasto");
    input.papeles.aprueba = { persona: "Gerencia", estado: "confirmado", fuente: "Lo dijo Marta en la reunión", fecha_confirmacion: "2026-11-20" };
    expect(checkDealMap(dealMapSchema.parse(input), TODAY)).toEqual([]);
  });
  it("fechas de confirmación futuras y fechas sin compromiso no valen", () => {
    const input = emptyDealMap();
    input.papeles.evalua = { persona: "Marta", estado: "hipotesis", fuente: "", fecha_confirmacion: "2026-12-01" };
    input.compromiso_cliente_fecha = "2026-12-05";
    input.criterio_estado = "confirmado";
    const errors = checkDealMap(dealMapSchema.parse(input), TODAY).join(" | ");
    for (const piece of ["no puede ser futura", "falta el compromiso", "criterio de adjudicación"]) expect(errors).toContain(piece);
  });
});
