import { describe, expect, it } from "vitest";

import { collectNumbers, extractNumbers, verifyNumbers } from "./numbers";

const values = (text: string) => extractNumbers(text).map((n) => [n.value * n.scale, n.unit]);

describe("extractNumbers", () => {
  it("lee el formato español con unidades", () => {
    expect(values("Ingresos de 1.234.567,89 € y margen del 12,5 %.")).toEqual([
      [1234567.89, "moneda"],
      [12.5, "porcentaje"],
    ]);
    expect(values("Cayó −3.926 €; el EBITDA fue de 45,8 k€ y la caja de 1,3 M€")).toEqual([
      [-3926, "moneda"],
      [45800, "moneda"],
      [1300000, "moneda"],
    ]);
    expect(values("unos 2,5 millones de euros y 300 mil euros")).toEqual([
      [2500000, "moneda"],
      [300000, "moneda"],
    ]);
    expect(values("87 días de cobro en 2026")).toEqual([
      [87, "otro"],
      [2026, "otro"],
    ]);
  });
  it("no confunde fechas ni identificadores pegados a letras", () => {
    expect(values("Del 2026-01-01 al 31/03/2026, cuenta A430")).toEqual([]);
  });
});

describe("verifyNumbers", () => {
  const data = [
    {
      filas: [
        { valores: { ingresos: "58590.23", margen_bruto_pct: "97.7160179101" }, variacion: { ingresos: { absoluta: "-1338.19" } } },
        { dimensiones: { antiguedad: { id: "2_31_60", nombre: "31-60 días" } }, valores: { pendiente_cobro: "26282.41" } },
      ],
      metadatos: { periodo: { desde: "2026-01-01", hasta: "2026-12-31" } },
    },
  ];
  it("acepta cifras redondeadas como se muestran", () => {
    const text = "Los ingresos de 2026 fueron 58.590,23 € (58,6 k€), con un margen del 97,7 % y 26.282 € vencidos entre 31 y 60 días. Bajaron 1.338 €.";
    expect(verifyNumbers(text, data, "")).toMatchObject({ ok: true, unsupported: [] });
  });
  it("rechaza una cifra que no sale de ninguna herramienta", () => {
    const result = verifyNumbers("Los ingresos fueron 58.590 € y crecerán un 15 % hasta 67.379 €.", data, "");
    expect(result.ok).toBe(false);
    expect(result.unsupported).toEqual(["15 %", "67.379 €"]);
  });
  it("no exige los números de la pregunta ni los enteros pequeños", () => {
    expect(verifyNumbers("De los 3 clientes que deben más de 90 días, ninguno supera los 500 €.", [], "¿quién me debe más de 90 días y más de 500 €?").ok).toBe(true);
    expect(verifyNumbers("Son 90 días.", [], "").ok).toBe(false);
  });
  it("cuenta filas y números dentro de nombres", () => {
    expect([...collectNumbers({ filas: [{ n: "0-30 días" }, { n: "x" }] })].sort((a, b) => a - b)).toEqual([0, 2, 30]);
  });
  it("una respuesta sin cifras pasa", () => {
    expect(verifyNumbers("No puedo responder a eso con las métricas disponibles.", [], "")).toEqual({ ok: true, unsupported: [], checked: 0 });
  });
});
