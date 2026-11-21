/** Cascada de la cuenta de resultados: de los ingresos al resultado neto. Solo ordena y da signo. */
export type PnlStep = {
  id: string;
  nombre: string;
  tipo: "inicio" | "paso" | "subtotal" | "total";
  valor: string;
  /** Línea de informe que hay detrás del paso, para filtrar por ella. */
  linea?: string;
};

type Row = { id: string; nombre: string; tipo: PnlStep["tipo"]; resta?: boolean; linea?: string };

const ROWS: Row[] = [
  { id: "ingresos", nombre: "Ingresos", tipo: "inicio", linea: "ingresos" },
  { id: "coste_ventas", nombre: "Coste de ventas", tipo: "paso", resta: true, linea: "coste_ventas" },
  { id: "margen_bruto", nombre: "Margen bruto", tipo: "subtotal" },
  { id: "otros_ingresos", nombre: "Otros ingresos", tipo: "paso", linea: "otros_ingresos" },
  { id: "gastos_personal", nombre: "Personal", tipo: "paso", resta: true, linea: "personal" },
  { id: "otros_gastos_explotacion", nombre: "Otros gastos", tipo: "paso", resta: true, linea: "otros_gastos_explotacion" },
  { id: "ebitda", nombre: "EBITDA", tipo: "subtotal" },
  { id: "amortizaciones", nombre: "Amortizaciones", tipo: "paso", resta: true, linea: "amortizaciones" },
  { id: "resultado_explotacion", nombre: "Resultado de explotación", tipo: "subtotal" },
  { id: "resultado_financiero", nombre: "Resultado financiero", tipo: "paso", linea: "financieros" },
  { id: "otros_resultados", nombre: "Otros resultados", tipo: "paso", linea: "otros_resultados" },
  { id: "impuesto_beneficios", nombre: "Impuesto sobre beneficios", tipo: "paso", resta: true, linea: "impuestos" },
  { id: "resultado_neto", nombre: "Resultado neto", tipo: "total" },
];

export const PNL_METRICS = ROWS.map((row) => row.id);

/** Partidas de la cuenta de resultados: línea de informe y métrica que la mide. */
export const PNL_LINES: Record<string, { metric: string; nombre: string; gasto: boolean }> = {
  ingresos: { metric: "ingresos", nombre: "Ingresos", gasto: false },
  otros_ingresos: { metric: "otros_ingresos", nombre: "Otros ingresos", gasto: false },
  coste_ventas: { metric: "coste_ventas", nombre: "Coste de ventas", gasto: true },
  personal: { metric: "gastos_personal", nombre: "Personal", gasto: true },
  otros_gastos_explotacion: { metric: "otros_gastos_explotacion", nombre: "Otros gastos", gasto: true },
  amortizaciones: { metric: "amortizaciones", nombre: "Amortizaciones", gasto: true },
  financieros: { metric: "resultado_financiero", nombre: "Resultado financiero", gasto: false },
  otros_resultados: { metric: "otros_resultados", nombre: "Otros resultados", gasto: false },
  impuestos: { metric: "impuesto_beneficios", nombre: "Impuesto sobre beneficios", gasto: true },
};

/** Cambia el signo de un decimal en texto, sin pasar por coma flotante. */
export function negate(value: string): string {
  if (/^-?0+(\.0+)?$/.test(value)) return "0";
  return value.startsWith("-") ? value.slice(1) : `-${value}`;
}

/** Valor absoluto de un decimal en texto. */
export function magnitude(value: string): string {
  return value.startsWith("-") ? value.slice(1) : value;
}

const isZero = (value: string) => /^-?0+(\.0+)?$/.test(value);

/** Un gasto resta; un paso sin importe no se dibuja. */
export function pnlSteps(totals: Record<string, string | null>): PnlStep[] {
  const steps: PnlStep[] = [];
  for (const row of ROWS) {
    const raw = totals[row.id] ?? "0";
    if (row.tipo === "paso" && isZero(raw)) continue;
    steps.push({
      id: row.id,
      nombre: row.nombre,
      tipo: row.tipo,
      valor: row.resta ? negate(raw) : raw,
      linea: row.linea,
    });
  }
  return steps;
}
