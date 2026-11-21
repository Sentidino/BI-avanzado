import { describe, expect, it } from "vitest";

import { buildWorkbook, typedCell } from "./xlsx";

describe("exportación a Excel", () => {
  it("da a cada celda el tipo de su columna", () => {
    expect(typedCell("1234,5", "number")).toBe(1234.5);
    expect(typedCell("-80", "number")).toBe(-80);
    expect(typedCell("2026-01-15", "date")).toEqual(new Date("2026-01-15T00:00:00Z"));
    expect(typedCell("=HYPERLINK(\"x\")", undefined)).toBe('=HYPERLINK("x")');
    expect(typedCell(null, "number")).toBeNull();
    expect(typedCell("sin fecha", "date")).toBe("sin fecha");
  });

  it("genera un libro que se puede volver a leer, con las fórmulas como texto", async () => {
    const blob = await buildWorkbook(
      "Apuntes",
      [{ label: "Fecha", type: "date" }, { label: "Concepto" }, { label: "Saldo", type: "number" }],
      [
        ["2026-01-15", "Factura A", "1210,5"],
        ["2026-01-16", "=1+1", "-121"],
      ],
    );
    const { Workbook } = await import("exceljs");
    const workbook = new Workbook();
    await workbook.xlsx.load(await blob.arrayBuffer());
    const sheet = workbook.getWorksheet("Apuntes");
    expect(sheet?.getCell("A1").value).toBe("Fecha");
    expect(sheet?.getCell("C2").value).toBe(1210.5);
    expect(sheet?.getCell("A2").value).toBeInstanceOf(Date);
    // Texto literal: Excel no lo evalúa.
    expect(sheet?.getCell("B3").value).toBe("=1+1");
    expect(sheet?.getCell("B3").type).not.toBe(6);
    expect(sheet?.rowCount).toBe(3);
  });
});
