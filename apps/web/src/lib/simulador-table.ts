/**
 * Tabla mes a mes del simulador (SIM-5b): lo que devuelve el motor, cómo se convierte lo pegado o
 * subido en celdas de texto y cómo se arma la plantilla. Sin acceso a datos, para poder probarlo.
 *
 * Aquí **no se interpreta ningún importe** (regla 3 de CLAUDE.md): el archivo se lee en el navegador
 * y al motor solo viaja el **texto de las celdas**, que es quien lo analiza con `Decimal` y da un
 * mensaje por celda mala. Lo único que se hace con un número de Excel es escribirlo como texto.
 */
import { z } from "zod";

import { monthYear } from "@/lib/simulador-schema";
import { planContent } from "@/lib/simulador-wizard";
import { formatAmountInput } from "@/lib/targets-format";
import type { SheetColumn } from "@/lib/xlsx";

export const MAX_ROWS = 100;
export const MAX_COLUMNS = 40;
export const MAX_CELL = 40;
export const MAX_FILE_BYTES = 1_000_000;

const money = z.string().regex(/^-?\d+(\.\d+)?$/);

export const tableRowSchema = z.object({
  tipo: z.enum(["ventas", "gastos"]),
  id: z.string(),
  nombre: z.string(),
  metodo: z.string(),
  valores: z.array(money),
  total: money,
  convierte: z.boolean(),
});
export const tableViewSchema = z.object({ meses: z.array(z.string()), filas: z.array(tableRowSchema) });
export type TableRow = z.infer<typeof tableRowSchema>;
export type TableView = z.infer<typeof tableViewSchema>;

const importError = z.object({
  fila: z.number().int().nullable(),
  columna: z.number().int().nullable(),
  celda: z.string().nullable(),
  mes: z.string().nullable(),
  mensaje: z.string(),
});
const importRow = z.object({
  fila: z.number().int(),
  tipo: z.enum(["ventas", "gastos"]),
  nombre: z.string(),
  total: money,
  nota: z.string().nullable(),
  accion: z.enum(["actualiza", "crea", "sin_cambios"]),
  convierte: z.boolean(),
});
export const tableImportSchema = z.object({
  meses: z.array(z.string()),
  errores: z.array(importError),
  filas: z.array(importRow),
  aplicable: z.boolean(),
  sin_cambios: z.boolean(),
  plan: planContent.nullable(),
});
export type TableImport = z.infer<typeof tableImportSchema>;
export type ImportError = z.infer<typeof importError>;

export const spreadSchema = z.object({ valores: z.array(money) });

export type Grid = (string | null)[][];

export const KIND_LABEL = { ventas: "Ventas", gastos: "Gasto fijo" } as const;

// ------------------------------------------------------------------------------------ textos

/** «2027-03» -> «marzo de 2027». */
export const monthLabel = (month: string): string => monthYear(Number(month.slice(5, 7)), Number(month.slice(0, 4)));

/** Importe del motor («12000.50») a como se escribe en español («12.000,50»). */
export const cellText = (value: string): string => formatAmountInput(value);

/**
 * Un número de Excel a texto con coma decimal («1234.56» -> «1234,56»). Nunca pasa por una operación:
 * si trae decimales de más (por una fórmula) el motor lo rechaza y pide redondear.
 */
export function numberToText(value: number): string {
  let text = String(value);
  if (/e/i.test(text)) text = value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
  return text.replace(".", ",");
}

/** El valor de una celda de Excel a texto: números, fechas (mes), fórmulas (su resultado) y texto. */
export function excelCellText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() === "" ? null : value.trim();
  if (typeof value === "number") return numberToText(value);
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (value instanceof Date) return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}`;
  if (typeof value === "object") {
    const object = value as Record<string, unknown>;
    if ("result" in object) return excelCellText(object.result);
    if (Array.isArray(object.richText)) return excelCellText((object.richText as { text?: string }[]).map((part) => part.text ?? "").join(""));
    if (typeof object.text === "string") return excelCellText(object.text);
    if (typeof object.error === "string") return object.error;
  }
  return null;
}

/** Texto copiado de Excel (columnas con tabulador, filas con salto de línea) a celdas. */
export function parseClipboard(text: string): Grid {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  if (normalized === "") return [];
  return normalized.split("\n").map((line) => line.split("\t").map((cell) => (cell.trim() === "" ? null : cell.replace(/^"([\s\S]*)"$/, "$1").trim())));
}

/** Por qué no se puede ni mandar esta tabla al motor (tamaño), con el mensaje para el usuario. */
export function gridLimit(grid: Grid): string | null {
  if (grid.length > MAX_ROWS) return `La tabla tiene ${grid.length} filas: el máximo son ${MAX_ROWS}.`;
  for (const [r, row] of grid.entries()) {
    if (row.length > MAX_COLUMNS) return `La fila ${r + 1} tiene ${row.length} columnas: el máximo son ${MAX_COLUMNS}.`;
    for (const [c, cell] of row.entries()) {
      if (cell !== null && cell.length > MAX_CELL) return `La celda ${columnLetter(c + 1)}${r + 1} tiene demasiado texto (máximo ${MAX_CELL} caracteres).`;
    }
  }
  return null;
}

export function columnLetter(index: number): string {
  let letters = "";
  let rest = index;
  while (rest > 0) {
    const part = (rest - 1) % 26;
    letters = String.fromCharCode(65 + part) + letters;
    rest = Math.floor((rest - 1) / 26);
  }
  return letters;
}

// ------------------------------------------------------------------------- tabla ↔ celdas

export const gridHeader = (months: string[]): string[] => ["Tipo", "Concepto", ...months.map(monthLabel)];

/** Las filas de un tipo (o de todos) como celdas de texto, con su fila de títulos. */
export function viewToGrid(view: TableView, kind?: TableRow["tipo"]): Grid {
  const rows = view.filas.filter((row) => !kind || row.tipo === kind);
  return [gridHeader(view.meses), ...rows.map((row) => [KIND_LABEL[row.tipo], row.nombre, ...row.valores.map(cellText)])];
}

/** La plantilla de Excel: lo mismo que ve la tabla, con los importes como números de Excel. */
export function templateSheet(view: TableView): { columns: SheetColumn[]; rows: (string | null)[][] } {
  return {
    columns: [{ label: "Tipo" }, { label: "Concepto" }, ...view.meses.map((month) => ({ label: monthLabel(month), type: "number" as const }))],
    rows: view.filas.map((row) => [KIND_LABEL[row.tipo], row.nombre, ...row.valores]),
  };
}

/** Las celdas que ha leído `exceljs`, fila a fila **respetando la numeración de Excel**. */
export function worksheetToGrid(read: (row: number, column: number) => unknown, rowCount: number, columnCount: number): Grid {
  return Array.from({ length: rowCount }, (_, r) => Array.from({ length: columnCount }, (_, c) => excelCellText(read(r + 1, c + 1))));
}

/** Lee un .xlsx en el navegador y devuelve el texto de sus celdas. La librería se carga al usarla. */
export async function fileToGrid(file: File): Promise<{ ok: true; grid: Grid } | { ok: false; error: string }> {
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, error: "Sube un archivo de Excel (.xlsx). Si lo tienes en otro formato, ábrelo y guárdalo como .xlsx." };
  if (file.size > MAX_FILE_BYTES) return { ok: false, error: "El archivo es demasiado grande (máximo 1 MB): una tabla de un plan no pesa tanto." };
  try {
    const { Workbook } = await import("exceljs");
    const workbook = new Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const sheet = workbook.worksheets[0];
    if (!sheet || sheet.rowCount === 0) return { ok: false, error: "El archivo no tiene ninguna fila con datos." };
    if (sheet.rowCount > MAX_ROWS) return { ok: false, error: `La hoja tiene ${sheet.rowCount} filas: el máximo son ${MAX_ROWS}.` };
    const columns = Math.min(Math.max(sheet.columnCount, 1), MAX_COLUMNS + 1);
    const grid = worksheetToGrid((r, c) => sheet.getRow(r).getCell(c).value, sheet.rowCount, columns);
    const limit = gridLimit(grid);
    return limit ? { ok: false, error: limit } : { ok: true, grid };
  } catch {
    return { ok: false, error: "No se ha podido leer el archivo. ¿Es un Excel (.xlsx) sin contraseña?" };
  }
}

/**
 * Pega un bloque (filas × columnas) en la rejilla a partir de una celda, recortando lo que no cabe.
 * Devuelve la rejilla nueva y cuántas celdas se han dejado fuera.
 */
export function pasteBlock(cells: string[][], block: Grid, row: number, column: number): { cells: string[][]; ignored: number } {
  const next = cells.map((line) => [...line]);
  let ignored = 0;
  for (const [r, line] of block.entries()) {
    for (const [c, value] of line.entries()) {
      const target = next[row + r]?.[column + c];
      if (target === undefined) {
        if (value !== null) ignored += 1;
        continue;
      }
      (next[row + r] as string[])[column + c] = value ?? "";
    }
  }
  return { cells: next, ignored };
}
