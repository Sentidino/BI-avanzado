/**
 * CSV para Excel en español: separador punto y coma, decimales con coma y BOM para los acentos.
 * Las celdas que empiezan por = + - @ se neutralizan para que Excel no las ejecute como fórmula.
 */
export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const cell = (value: string | number | null) => {
    if (value === null) return "";
    let text = String(value);
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text) && !/^-?\d+(,\d+)?$/.test(text)) text = `'${text}`;
    return /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return `﻿${[header, ...rows].map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`;
}

/** "1234.5" -> "1234,5": número que Excel en español reconoce como tal. */
export function csvAmount(value: string): string {
  return value.replace(".", ",");
}
