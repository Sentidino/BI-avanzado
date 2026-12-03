/**
 * Columnas declarativas de DataTable: solo datos, para que el servidor pueda pasarlas al cliente.
 * El formato (es-ES, euros, porcentajes) lo pone la tabla según el tipo.
 */
export type DataColumn = {
  id: string;
  label: string;
  /** `link` abre Odoo en otra pestaña; `page` es un enlace a otra pantalla de la app. */
  kind: "text" | "money" | "int" | "percent" | "days" | "date" | "link" | "page";
  /** Oculta al empezar; se puede mostrar desde «Columnas». */
  hidden?: boolean;
  /** false: siempre visible (la columna que identifica la fila). */
  hideable?: boolean;
  /** Texto de una celda sin valor cuando no significa «No evaluable» (p. ej., «Fuera del periodo»). */
  empty?: string;
};

/** Valor de una celda: importes como texto («1234.50»), tanto por uno en porcentajes, enlaces con su texto. */
export type CellValue = string | number | null | { text: string; href: string | null };

export type DataRow = Record<string, CellValue>;
