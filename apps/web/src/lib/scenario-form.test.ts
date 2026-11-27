import { describe, expect, it } from "vitest";

import { parseAssumptions } from "./scenario-form";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe("supuestos del formulario de escenarios", () => {
  it("los campos vacíos se omiten y la coma decimal se acepta", () => {
    const parsed = parseAssumptions(form({ horizonte: "24", dias_cobro: "45,5", margen_bruto_pct: "" }));
    expect(parsed).toEqual({ supuestos: { horizonte: 24, dias_cobro: "45.5" } });
  });

  it("lee CAPEX y préstamos con los nombres que espera el motor", () => {
    const parsed = parseAssumptions(
      form({
        capex_1_nombre: "Maquinaria", capex_1_importe: "6000", capex_1_mes: "1", capex_1_vida: "120",
        prestamo_1_nombre: "Banco", prestamo_1_importe: "4000", prestamo_1_mes: "1", prestamo_1_tipo: "5,5", prestamo_1_plazo: "48", prestamo_1_carencia: "6",
      }),
    );
    expect(parsed).toEqual({
      supuestos: {
        horizonte: 12,
        capex: [{ nombre: "Maquinaria", importe: "6000", mes: 1, vida_util_meses: 120 }],
        prestamos: [{ nombre: "Banco", importe: "4000", mes_disposicion: 1, tipo_interes_pct: "5.5", plazo_meses: 48, carencia_meses: 6 }],
      },
    });
  });

  it("una fila a medias dice qué falta, y una vacía se ignora", () => {
    expect(parseAssumptions(form({ capex_2_nombre: "Furgoneta", capex_2_importe: "20000" }))).toEqual({ error: "CAPEX 2 está incompleto: falta «mes»." });
    expect(parseAssumptions(form({ prestamo_1_nombre: "Banco", prestamo_1_importe: "x" }))).toEqual({ error: "Préstamo 1: el valor de «importe» no es válido." });
    expect(parseAssumptions(form({ capex_1_nombre: "" }))).toEqual({ supuestos: { horizonte: 12 } });
  });

  it("rechaza un horizonte fuera de rango y un número que no lo es", () => {
    expect(parseAssumptions(form({ horizonte: "37" }))).toEqual({ error: "El horizonte es de 1 a 36 meses." });
    expect(parseAssumptions(form({ dias_cobro: "treinta" }))).toEqual({ error: "El valor de «dias_cobro» no es un número válido." });
  });
});
