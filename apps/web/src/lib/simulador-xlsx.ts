/**
 * Excel del simulador (SIM-7a): un libro con varias hojas y la etiqueta «SIMULACIÓN — NO REAL» en
 * lo más alto de cada una y en las propiedades del archivo. La librería se carga solo cuando alguien
 * pulsa el botón. Los importes llegan del motor como texto decimal y solo aquí se pasan a número,
 * porque una celda de Excel numérica lo necesita (igual que `xlsx.ts`).
 */
import { SIM_LABEL, type SimSheet } from "@/lib/simulador-export";
import { typedCell } from "@/lib/xlsx";

/** Excel limita el nombre de la hoja a 31 letras y prohíbe unos cuantos signos. */
export const sheetName = (name: string): string => name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Hoja";

export async function buildSimWorkbook(input: { title: string; subtitle: string; sheets: SimSheet[] }): Promise<Blob> {
  const { Workbook } = await import("exceljs");
  const workbook = new Workbook();
  workbook.created = new Date();
  workbook.title = `${input.title} — ${SIM_LABEL}`;
  workbook.subject = SIM_LABEL;
  for (const sheet of input.sheets) {
    const ws = workbook.addWorksheet(sheetName(sheet.name));
    const last = Math.max(sheet.columns.length, 1);
    ws.addRow([SIM_LABEL]);
    ws.addRow([input.subtitle]);
    ws.addRow([]);
    ws.getRow(1).font = { bold: true, size: 14, color: { argb: "FF9A3412" } };
    ws.getRow(2).font = { italic: true, color: { argb: "FF52525B" } };
    if (last > 1) {
      ws.mergeCells(1, 1, 1, last);
      ws.mergeCells(2, 1, 2, last);
    }
    ws.getRow(4).values = sheet.columns.map((column) => column.label);
    ws.getRow(4).font = { bold: true };
    sheet.columns.forEach((column, index) => {
      const col = ws.getColumn(index + 1);
      col.width = column.type === "number" ? 22 : index === 0 ? 46 : 28;
      if (column.type === "number") col.numFmt = "#,##0.00";
    });
    for (const row of sheet.rows) ws.addRow(row.map((cell, index) => typedCell(cell, sheet.columns[index]?.type)));
    ws.views = [{ state: "frozen", ySplit: 4 }];
    // Las notas son frases largas: se ajustan al ancho de la columna.
    if (sheet.columns.length === 1) {
      ws.getColumn(1).width = 110;
      ws.getColumn(1).alignment = { wrapText: true, vertical: "top" };
    }
  }
  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
