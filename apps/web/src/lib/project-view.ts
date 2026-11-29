/**
 * Lógica de presentación de los proyectos, sin acceso a datos: orden de gravedad, semáforos y
 * las series que dibujan las gráficas. Los importes llegan como cadenas del motor y aquí solo se
 * convierten a número para dibujar o comparar.
 */
export type Severity = "critica" | "aviso" | "info";

export const SEVERITY_ORDER: Record<Severity, number> = { critica: 0, aviso: 1, info: 2 };
export const SEVERITY_LABEL: Record<Severity, string> = { critica: "Crítica", aviso: "Aviso", info: "Informativa" };

/** Gravedad del peor elemento de una lista, o null si no hay ninguno. */
export function worstSeverity(items: Severity[]): Severity | null {
  return items.reduce<Severity | null>((worst, item) => (worst === null || SEVERITY_ORDER[item] < SEVERITY_ORDER[worst] ? item : worst), null);
}

/** Margen por debajo del mínimo del cliente. Sin margen medible no se juzga: ni bien ni mal. */
export function belowMargin(marginPct: string | null, floorPct: string): boolean | null {
  return marginPct === null ? null : Number(marginPct) < Number(floorPct);
}

/** Índice de coste o de plazo: por debajo de 1 es peor de lo previsto. */
export function indexState(value: string | null): "bien" | "mal" | null {
  if (value === null) return null;
  return Number(value) >= 1 ? "bien" : "mal";
}

/**
 * Posición del mes en curso en la curva S (último mes que ya empezó), para marcar «hoy». Si
 * todos los meses son futuros o pasados devuelve null y no se dibuja la marca.
 */
export function todayIndex(months: string[], currentMonth: string): number | null {
  const index = months.indexOf(currentMonth);
  return index === -1 ? null : index;
}

export type BridgeStep = { label: string; value: number; kind: "teorico" | "real" | "previsto" };

/** Los tres márgenes del puente teórico → real hoy → previsto al cierre; solo los que se pueden calcular. */
export function marginBridge(margin: { teorico: string | null; real_hoy: string | null; previsto_al_cierre: string | null }): BridgeStep[] {
  const steps: BridgeStep[] = [];
  if (margin.teorico !== null) steps.push({ label: "Teórico (presupuesto)", value: Number(margin.teorico), kind: "teorico" });
  if (margin.real_hoy !== null) steps.push({ label: "Real hasta hoy", value: Number(margin.real_hoy), kind: "real" });
  if (margin.previsto_al_cierre !== null) steps.push({ label: "Previsto al cierre", value: Number(margin.previsto_al_cierre), kind: "previsto" });
  return steps;
}

export type ProgressMeasure = { label: string; value: number; reference: boolean };

/** Las medidas de avance disponibles (nunca un cero inventado) y cuál es la de referencia. */
export function progressMeasures(avance: { referencia_base: string | null; por_tareas_pct: string | null; por_horas_pct: string | null; por_hitos_pct: string | null; declarado: { avance_pct: number | null } | null }): ProgressMeasure[] {
  const rows: [string, string | null, string][] = [
    ["Por tareas", avance.por_tareas_pct, "tareas"],
    ["Por horas", avance.por_horas_pct, "horas"],
    ["Por hitos", avance.por_hitos_pct, "hitos"],
    ["Declarado en Odoo", avance.declarado?.avance_pct == null ? null : String(avance.declarado.avance_pct), "declarado"],
  ];
  return rows.flatMap(([label, value, base]) => (value === null ? [] : [{ label, value: Number(value), reference: avance.referencia_base === base }]));
}

/** Etiqueta de estado de Odoo (`on_track`, `at_risk`, `off_track`, `on_hold`, `done`). */
export function odooStatusLabel(status: string | null): string {
  switch (status) {
    case "on_track":
      return "En marcha";
    case "at_risk":
      return "En riesgo";
    case "off_track":
      return "Descontrolado";
    case "on_hold":
      return "En pausa";
    case "done":
      return "Hecho";
    default:
      return "Sin estado";
  }
}
