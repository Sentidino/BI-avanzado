import { describe, expect, it } from "vitest";

import { buildWorkbook } from "./xlsx";
import {
  cellText,
  columnLetter,
  excelCellText,
  fileToGrid,
  gridLimit,
  MAX_FILE_BYTES,
  monthLabel,
  numberToText,
  parseClipboard,
  pasteBlock,
  tableImportSchema,
  tableViewSchema,
  templateSheet,
  viewToGrid,
  worksheetToGrid,
  type TableView,
} from "./simulador-table";

const view: TableView = {
  meses: ["2027-01", "2027-02", "2027-03"],
  filas: [
    { tipo: "ventas", id: "v_a", nombre: "Servicios", metodo: "importe", valores: ["10000.00", "10000.00", "12000.50"], total: "32000.50", convierte: true },
    { tipo: "gastos", id: "g_a", nombre: "Alquiler", metodo: "mensual", valores: ["0.00", "500.00", "500.00"], total: "1000.00", convierte: true },
  ],
};

describe("simulador: de un número de Excel a texto", () => {
  it("escribe el número tal cual, con coma decimal y sin operar con él", () => {
    expect(numberToText(1234.56)).toBe("1234,56");
    expect(numberToText(-80)).toBe("-80");
    expect(numberToText(12000.5)).toBe("12000,5");
    expect(numberToText(0.1 + 0.2)).toBe("0,30000000000000004"); // el motor lo rechazará y pedirá redondear
    expect(numberToText(1e21)).toBe("1e+21"); // tampoco vale: se rechaza, no se inventa
  });

  it("lee cada tipo de celda: texto, fecha, fórmula, texto con formato y error", () => {
    expect(excelCellText("  Servicios ")).toBe("Servicios");
    expect(excelCellText("   ")).toBeNull();
    expect(excelCellText(null)).toBeNull();
    expect(excelCellText(2500)).toBe("2500");
    expect(excelCellText(new Date(Date.UTC(2027, 2, 1)))).toBe("2027-03");
    expect(excelCellText({ formula: "=A1+1", result: 12.5 })).toBe("12,5");
    expect(excelCellText({ richText: [{ text: "Alqui" }, { text: "ler" }] })).toBe("Alquiler");
    expect(excelCellText({ error: "#DIV/0!" })).toBe("#DIV/0!");
  });

  it("conserva la numeración de filas de Excel aunque haya filas vacías", () => {
    const sheet = [[null, null], ["Tipo", "Concepto"], ["Ventas", 5]];
    const grid = worksheetToGrid((r, c) => sheet[r - 1]?.[c - 1], 3, 2);
    expect(grid).toEqual([[null, null], ["Tipo", "Concepto"], ["Ventas", "5"]]);
  });
});

describe("simulador: pegar desde Excel", () => {
  it("convierte el texto copiado en celdas, con tabuladores y saltos de línea de cualquier sistema", () => {
    expect(parseClipboard("10\t20\n30\t\n")).toEqual([["10", "20"], ["30", null]]);
    expect(parseClipboard("1,5\t\"2,5\"\r\n3\t4\r\n")).toEqual([["1,5", "2,5"], ["3", "4"]]);
    expect(parseClipboard("")).toEqual([]);
  });

  it("pega a partir de una celda y recorta lo que no cabe, diciendo cuánto", () => {
    const cells = [["", "", ""], ["", "", ""]];
    const out = pasteBlock(cells, [["1", "2"], ["3", "4"]], 1, 2);
    expect(out.cells).toEqual([["", "", ""], ["", "", "1"]]);
    expect(out.ignored).toBe(3);
    expect(cells[1]).toEqual(["", "", ""]); // no toca lo anterior
    const inside = pasteBlock(cells, [["1", null]], 0, 0);
    expect(inside.cells[0]).toEqual(["1", "", ""]);
    expect(inside.ignored).toBe(0);
  });

  it("avisa de una tabla demasiado grande antes de mandarla", () => {
    expect(gridLimit([["a", "b"]])).toBeNull();
    expect(gridLimit(Array.from({ length: 101 }, () => ["x"]))).toBe("La tabla tiene 101 filas: el máximo son 100.");
    expect(gridLimit([["x".repeat(41)]])).toBe("La celda A1 tiene demasiado texto (máximo 40 caracteres).");
    expect(gridLimit([[null], Array.from({ length: 41 }, () => "1")])).toBe("La fila 2 tiene 41 columnas: el máximo son 40.");
  });

  it("nombra las columnas como Excel", () => {
    expect([1, 3, 26, 27, 52, 53].map(columnLetter)).toEqual(["A", "C", "Z", "AA", "AZ", "BA"]);
  });
});

describe("simulador: la tabla como celdas y como plantilla", () => {
  it("pone la fila de títulos con los meses en palabras y los importes en español", () => {
    expect(monthLabel("2027-03")).toBe("marzo de 2027");
    expect(cellText("12000.50")).toBe("12.000,50");
    expect(viewToGrid(view)).toEqual([
      ["Tipo", "Concepto", "enero de 2027", "febrero de 2027", "marzo de 2027"],
      ["Ventas", "Servicios", "10.000", "10.000", "12.000,50"],
      ["Gasto fijo", "Alquiler", "0", "500", "500"],
    ]);
    expect(viewToGrid(view, "gastos")).toHaveLength(2);
    expect(viewToGrid(view, "gastos")[1]?.[1]).toBe("Alquiler");
  });

  it("la plantilla lleva los importes como números de Excel y se puede volver a leer igual", async () => {
    const { columns, rows } = templateSheet(view);
    expect(columns.map((c) => c.label)).toEqual(["Tipo", "Concepto", "enero de 2027", "febrero de 2027", "marzo de 2027"]);
    const blob = await buildWorkbook("Plan", columns, rows);
    const read = await fileToGrid(new File([blob], "plantilla.xlsx"));
    expect(read).toEqual({
      ok: true,
      grid: [
        ["Tipo", "Concepto", "enero de 2027", "febrero de 2027", "marzo de 2027"],
        ["Ventas", "Servicios", "10000", "10000", "12000,5"],
        ["Gasto fijo", "Alquiler", "0", "500", "500"],
      ],
    });
  });

  it("rechaza lo que no es un Excel, es demasiado grande o está roto, con su mensaje", async () => {
    expect(await fileToGrid(new File(["x"], "tabla.csv"))).toMatchObject({ ok: false, error: expect.stringContaining(".xlsx") });
    const big = new File([new Uint8Array(MAX_FILE_BYTES + 1)], "grande.xlsx");
    expect(await fileToGrid(big)).toMatchObject({ ok: false, error: expect.stringContaining("demasiado grande") });
    expect(await fileToGrid(new File(["no es un zip"], "roto.xlsx"))).toMatchObject({ ok: false, error: expect.stringContaining("No se ha podido leer") });
  });
});

describe("simulador: lo que devuelve el motor", () => {
  it("acepta la vista y la importación, y rechaza un importe que llega como número", () => {
    expect(tableViewSchema.safeParse(view).success).toBe(true);
    expect(tableViewSchema.safeParse({ ...view, filas: [{ ...view.filas[0], total: 32000.5 }] }).success).toBe(false);
    const bad = { meses: ["2027-01"], errores: [{ fila: 2, columna: 3, celda: "C2", mes: "2027-01", mensaje: "Fila 2…" }], filas: [], aplicable: false, sin_cambios: false, plan: null };
    expect(tableImportSchema.safeParse(bad).success).toBe(true);
  });
});
