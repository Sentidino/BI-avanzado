import { describe, expect, it } from "vitest";

import { weeks } from "./af2-conversation";
import { buildMoves, cobrosMovibles, comparison, type MoveDraft } from "./af2-simulador";
import { packageSchema, type Af2Package } from "./af2-package";
import { PACKAGE } from "../../test/af2-fixture";

const partida = (clave: string, tipo: string, semana: number, importe: string) => ({
  id: `partida_${clave.replace(/[^a-z0-9]/gi, "_")}`,
  tipo: "documento",
  etiqueta: `Cobro ${clave}`,
  referencia: { clave, tipo, semana, importe, fecha: "2027-01-05", factura_id: 12, contacto: "Cliente Uno", estimado: false },
});

/** El paquete de prueba con tres partidas: dos cobros del horizonte y un pago. */
const pkg: Af2Package = packageSchema.parse({
  ...PACKAGE,
  // Las semanas de la serie base del paquete de prueba: la semana 1 termina el 2026-12-17.
  series: [
    {
      ...PACKAGE.series[0],
      puntos: Array.from({ length: 13 }, (_, index) => {
        const day = new Date(Date.UTC(2026, 11, 17 + index * 7));
        return { x: day.toISOString().slice(0, 10), etiqueta: `Semana ${index + 1}`, valor: "20000.00", estado: "previsto" };
      }),
    },
  ],
  evidencias: [
    ...PACKAGE.evidencias,
    partida("factura:12", "cobros", 3, "2500.00"),
    partida("factura:13", "cobros_recurrentes", 1, "9000.00"),
    partida("factura:14", "pagos", 2, "700.00"),
    partida("factura:15", "cobros", 20, "300.00"),
  ],
});

const draft = (clave: string, semanaDestino: number, importe: string | null = null): MoveDraft => ({ clave, semanaDestino, importe });

describe("cobros que se pueden mover", () => {
  it("solo los cobros del horizonte, del mayor al menor", () => {
    expect(cobrosMovibles(pkg).map((item) => item.clave)).toEqual(["factura:13", "factura:12"]);
  });
});

describe("movimientos traducidos a supuestos", () => {
  it("mover un cobro entero lleva su último día de la semana de destino y ningún importe", () => {
    const built = buildMoves([draft("factura:12", 5)], pkg);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const target = weeks(pkg)[4]!;
    expect(built.moves).toEqual([{ tipo: "mover", clave: "factura:12", a_fecha: target.date, importe: null }]);
    expect(built.textos[0]).toBe("Mover 2500.00 € de «Cobro factura:12» de la semana 3 a la 5.");
  });

  it("mover la cantidad completa es mover el cobro entero; una parte se guarda como importe", () => {
    expect(buildMoves([draft("factura:12", 5, "2500,00")], pkg)).toMatchObject({ ok: true, moves: [{ importe: null }] });
    expect(buildMoves([draft("factura:12", 5, "1.000,50")], pkg)).toMatchObject({ ok: true, moves: [{ importe: "1000.50" }] });
  });

  it("un movimiento que no cuadra no se guarda: se dice por qué", () => {
    const cases: [MoveDraft[], RegExp][] = [
      [[], /al menos un cobro/],
      [[draft("factura:14", 5)], /no está en el horizonte/],
      [[draft("factura:12", 3)], /ya cae en la semana 3/],
      [[draft("factura:12", 14)], /entre la 1 y la 13/],
      [[draft("factura:12", 5, "3000")], /supera el cobro/],
      [[draft("factura:12", 5, "0")], /cantidad positiva/],
      [[draft("factura:12", 5, "abc")], /cantidad positiva/],
      [[draft("factura:12", 5), draft("factura:13", 2), draft("factura:12", 6), draft("factura:13", 7)], /Como máximo 3/],
    ];
    for (const [drafts, message] of cases) {
      const built = buildMoves(drafts, pkg);
      expect(built.ok).toBe(false);
      if (!built.ok) expect(built.errors.join(" ")).toMatch(message);
    }
  });
});

describe("comparación con el cambio", () => {
  it("lo que el paquete no trae es pendiente, y un hecho condicional que no está es que no ocurre", () => {
    const rows = comparison(pkg);
    expect(rows.find((row) => row.label === "Menor colchón sobre la reserva")?.base).toMatch(/130\.000,00/);
    expect(rows.find((row) => row.label === "Menor colchón sobre la reserva")?.simulado).toBe("Pendiente");
    expect(rows.find((row) => row.label === "Primera semana por debajo de la reserva")?.simulado).toBe("No ocurre");
  });
});
