import { describe, expect, it } from "vitest";

import { amountText, parseLiquidityForm } from "./liquidity-forms";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("amountText", () => {
  it("lee importes escritos a la española sin pasar por coma flotante", () => {
    expect(amountText("150000")).toBe("150000.00");
    expect(amountText("150.000")).toBe("150000.00");
    expect(amountText("150.000,5")).toBe("150000.50");
    expect(amountText("1.234.567,89 €")).toBe("1234567.89");
    expect(amountText("150000.5")).toBe("150000.50");
    expect(amountText("0,10")).toBe("0.10");
    expect(amountText("0007")).toBe("7.00");
    // Más de 15 dígitos se conservan exactos: con Number se perderían céntimos.
    expect(amountText("999999999999999,99")).toBe("999999999999999.99");
  });

  it("rechaza lo que no es un importe", () => {
    for (const bad of ["", "abc", "-5", "1e5", "12,345", "1,2,3", "1.5.000,00", "1.23.456", "1234567890123456"]) {
      expect(amountText(bad), bad).toBeNull();
    }
  });
});

describe("parseLiquidityForm", () => {
  it("una reserva solo necesita importe y fecha de inicio", () => {
    expect(parseLiquidityForm(form({ tipo: "reserva", importe: "150.000", vigente_desde: "2026-01-01" }))).toEqual({
      ok: true,
      value: { tipo: "reserva", nombre: "Reserva operativa", importe: "150000.00", elegible: true, vigente_desde: "2026-01-01" },
    });
  });

  it("una línea lleva dispuesto, elegibilidad y vencimiento", () => {
    const parsed = parseLiquidityForm(
      form({ tipo: "linea", nombre: " Póliza Banco Uno ", importe: "100000", dispuesto: "25.000,50", elegible: "on", vigente_desde: "2026-01-01", vigente_hasta: "2026-12-31", nota: "Renueva en diciembre" }),
    );
    expect(parsed).toEqual({
      ok: true,
      value: { tipo: "linea", nombre: "Póliza Banco Uno", importe: "100000.00", dispuesto: "25000.50", elegible: true, vigente_desde: "2026-01-01", vigente_hasta: "2026-12-31", nota: "Renueva en diciembre" },
    });
    // Sin marcar «elegible» no cuenta como liquidez; sin dispuesto, cero dispuesto.
    const plain = parseLiquidityForm(form({ tipo: "linea", importe: "100000", vigente_desde: "2026-01-01" }));
    expect(plain.ok && plain.value).toMatchObject({ dispuesto: "0.00", elegible: false });
  });

  it("lo dispuesto de una reserva o de una caja restringida se ignora", () => {
    const parsed = parseLiquidityForm(form({ tipo: "restringida", importe: "80000", dispuesto: "10", vigente_desde: "2026-01-01" }));
    expect(parsed.ok && "dispuesto" in parsed.value).toBe(false);
  });

  it("explica qué falla", () => {
    const base = { tipo: "linea", importe: "100000", vigente_desde: "2026-01-01" };
    const message = (values: Record<string, string>) => {
      const parsed = parseLiquidityForm(form(values));
      return parsed.ok ? null : parsed.message;
    };
    expect(message({ ...base, tipo: "aval" })).toMatch(/Elige qué quieres registrar/);
    expect(message({ ...base, importe: "mucho" })).toMatch(/importe/);
    expect(message({ ...base, vigente_desde: "2026-02-30" })).toMatch(/desde qué fecha/);
    expect(message({ ...base, vigente_hasta: "2025-12-31" })).toMatch(/anterior/);
    expect(message({ ...base, dispuesto: "100000,01" })).toMatch(/no puede superar/);
    expect(message({ ...base, dispuesto: "x" })).toMatch(/dispuesto/);
  });
});
