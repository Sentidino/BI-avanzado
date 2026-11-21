/** Exportación a Excel. La librería se carga solo cuando alguien pulsa el botón. */
export type SheetColumn = { label: string; type?: "number" | "date" };
export type SheetCell = string | null;

/** Convierte las celdas de texto al tipo de su columna: número, fecha o texto. */
export function typedCell(value: SheetCell, type: SheetColumn["type"]): string | number | Date | null {
  if (value === null || value === "") return null;
  if (type === "number") {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : value;
  }
  if (type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00Z`);
  // Un texto que empieza como una fórmula se guarda como texto, no se ejecuta.
  return value;
}

export async function buildWorkbook(sheetName: string, columns: SheetColumn[], rows: SheetCell[][]): Promise<Blob> {
  const { Workbook } = await import("exceljs");
  const workbook = new Workbook();
  workbook.created = new Date();
  const sheet = workbook.addWorksheet(sheetName.slice(0, 31), { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = columns.map((column) => ({
    header: column.label,
    width: column.type === "number" ? 16 : column.type === "date" ? 13 : 28,
    style:
      column.type === "number"
        ? { numFmt: "#,##0.00", alignment: { horizontal: "right" } }
        : column.type === "date"
          ? { numFmt: "dd/mm/yyyy" }
          : {},
  }));
  sheet.getRow(1).font = { bold: true };
  for (const row of rows) {
    sheet.addRow(row.map((cell, index) => typedCell(cell, columns[index]?.type)));
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
