/**
 * Disposición personal de un informe: en qué orden ve cada usuario los bloques y cuáles oculta.
 * Solo presentación: no cambia qué datos ve. Sin acceso a datos, para poder probarlo.
 */
import type { ReportElement } from "@/lib/reports/schema";

/** Versión del esquema guardado. Una disposición de otra versión se ignora en lugar de romper. */
export const LAYOUT_VERSION = 1;

export type Layout = { version: number; orden: string[]; ocultos: string[] };

const KIND_LABELS: Record<string, string> = {
  kpi: "Indicadores",
  decisiones: "Lo más importante",
  texto: "Texto",
  tabla: "Tabla",
  bi_plus: "Bloque de BI+",
};

/** Nombre de un bloque en el panel de personalización. */
export function elementLabel(element: ReportElement): string {
  if (element.titulo) return element.titulo;
  return KIND_LABELS[element.tipo] ?? "Gráfica";
}

/** Orden por defecto: el de la rejilla, de arriba abajo y de izquierda a derecha. */
export function defaultOrder(elements: readonly ReportElement[]): ReportElement[] {
  return [...elements].sort((a, b) => a.pos.y - b.pos.y || a.pos.x - b.pos.x);
}

/**
 * Aplica la disposición guardada. Lo que ya no existe en el informe se ignora; lo que se ha
 * añadido después de guardar aparece al final, visible: un bloque nuevo no se pierde.
 */
export function applyLayout(elements: readonly ReportElement[], layout: Layout | null): { elements: ReportElement[]; personalized: boolean } {
  const ordered = defaultOrder(elements);
  if (!layout || layout.version !== LAYOUT_VERSION) return { elements: ordered, personalized: false };
  const byId = new Map(ordered.map((element) => [element.id, element]));
  const hidden = new Set(layout.ocultos);
  const seen = new Set<string>();
  const result: ReportElement[] = [];
  for (const id of layout.orden) {
    const element = byId.get(id);
    if (!element || seen.has(id)) continue;
    seen.add(id);
    if (!hidden.has(id)) result.push(element);
  }
  for (const element of ordered) if (!seen.has(element.id) && !hidden.has(element.id)) result.push(element);
  return { elements: result, personalized: true };
}

/** Valida lo que llega del navegador contra los bloques reales del informe. */
export function sanitizeLayout(elements: readonly ReportElement[], orden: unknown, ocultos: unknown): Layout | null {
  const ids = new Set(elements.map((element) => element.id));
  if (!Array.isArray(orden) || !Array.isArray(ocultos)) return null;
  const order = orden.filter((id): id is string => typeof id === "string" && ids.has(id));
  const hide = ocultos.filter((id): id is string => typeof id === "string" && ids.has(id));
  if (new Set(order).size !== order.length || order.length !== ids.size) return null;
  // Al menos un bloque visible: una pantalla vacía no es una preferencia útil.
  if (new Set(hide).size >= ids.size) return null;
  return { version: LAYOUT_VERSION, orden: order, ocultos: [...new Set(hide)] };
}

/**
 * Anchos en una disposición personal: los bloques se colocan en su orden en filas de 12 columnas
 * y, si una fila no se llena (por un bloque oculto), sus bloques se ensanchan en proporción.
 */
export function flowWidths(widths: readonly number[]): number[] {
  const result: number[] = [];
  let row: number[] = [];
  const flush = () => {
    const sum = row.reduce((a, b) => a + b, 0);
    if (!row.length) return;
    let used = 0;
    row.forEach((w, i) => {
      const span = i === row.length - 1 ? 12 - used : Math.max(1, Math.round((w * 12) / sum));
      used += span;
      result.push(span);
    });
    row = [];
  };
  for (const w of widths) {
    if (row.reduce((a, b) => a + b, 0) + w > 12) flush();
    row.push(Math.min(12, w));
  }
  flush();
  return result;
}
