/**
 * Exportación del simulador a Excel (SIM-7a): qué hojas salen y con qué filas. Sin acceso a datos
 * ni a la librería de Excel, para poder probarlo.
 *
 * Aquí **no se calcula ninguna cifra de negocio** (regla 3 de CLAUDE.md): todo importe, diferencia
 * y porcentaje es el que ya devolvió el motor y se ve en pantalla; solo se ordena en filas. Cada
 * hoja lleva la etiqueta «SIMULACIÓN — NO REAL» (la pone el constructor del libro, ver
 * `simulador-xlsx.ts`) y las notas de lo que el simulador no recoge.
 */
import { formatMonthYearShort } from "@/lib/format";
import type { Lab } from "@/lib/simulador-lab";
import { deficitText, type Compare } from "@/lib/simulador-scenarios";
import type { SheetCell, SheetColumn } from "@/lib/xlsx";

export const SIM_LABEL = "SIMULACIÓN — NO REAL";

export type SimSheet = { name: string; columns: SheetColumn[]; rows: SheetCell[][] };

const NUMBER = "number" as const;
const money = (value: string): SheetCell => value;

/** Lo que el simulador deja fuera, tal como lo dice la pantalla del laboratorio. */
export const LIMITS_NOTE = "Simulación con tus datos: no es una previsión ni un consejo fiscal. Quedan fuera el IVA, el impuesto por tramos, las existencias y las retenciones.";

/** Nombre de archivo seguro: sin tildes, en minúsculas y con guiones. */
export function fileSlug(text: string, fallback = "plan"): string {
  const slug = text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return slug || fallback;
}

type LabInput = {
  lab: Lab;
  /** Una línea por palanca movida y por suceso, ya redactadas. */
  levers: string[];
  /** Nombre del escenario que se ha abierto, si el usuario lo ha abierto de los guardados. */
  scenarioName?: string | null;
};

/** Plan frente a escenario: resumen, mes a mes, qué palanca explica cuánto, palancas y notas. */
export function labSheets({ lab, levers, scenarioName }: LabInput): SimSheet[] {
  const { base, escenario: scenario, diferencias } = lab;
  const a = base.indicadores;
  const b = scenario.indicadores;
  const scenarioLabel = scenarioName ? `Escenario «${scenarioName}»` : "Escenario";

  const summary: SimSheet = {
    name: "Resumen",
    columns: [{ label: "Concepto" }, { label: "Plan", type: NUMBER }, { label: scenarioLabel, type: NUMBER }, { label: "Diferencia", type: NUMBER }],
    rows: [
      ["Ventas del periodo (€)", money(a.ventas_total), money(b.ventas_total), money(diferencias.ventas)],
      ["Resultado del periodo (€)", money(a.resultado_total), money(b.resultado_total), money(diferencias.resultado)],
      ["Variación del resultado (%)", null, null, diferencias.resultado_pct],
      ["Caja mínima (€)", money(a.caja_minima.importe), money(b.caja_minima.importe), money(diferencias.caja_minima)],
      ["Caja al final (€)", money(a.caja_final), money(b.caja_final), money(diferencias.caja_final)],
      ["Meses sin caja (nº)", String(a.meses_en_deficit.length), String(b.meses_en_deficit.length), null],
    ],
  };

  const months = base.meses;
  const monthly: SimSheet = {
    name: "Mes a mes",
    columns: [
      { label: "Mes" },
      { label: "Ventas plan (€)", type: NUMBER },
      { label: `Ventas ${scenarioLabel.toLowerCase()} (€)`, type: NUMBER },
      { label: "Resultado plan (€)", type: NUMBER },
      { label: `Resultado ${scenarioLabel.toLowerCase()} (€)`, type: NUMBER },
      { label: "Caja al final plan (€)", type: NUMBER },
      { label: `Caja al final ${scenarioLabel.toLowerCase()} (€)`, type: NUMBER },
    ],
    rows: months.map((month, index) => [
      formatMonthYearShort(month),
      base.pyg.ventas[index] ?? null,
      scenario.pyg.ventas[index] ?? null,
      base.pyg.resultado[index] ?? null,
      scenario.pyg.resultado[index] ?? null,
      base.caja.caja_final[index] ?? null,
      scenario.caja.caja_final[index] ?? null,
    ]),
  };

  const effects: SimSheet = {
    name: "Qué explica la diferencia",
    columns: [{ label: "Palanca" }, { label: "Efecto en el resultado (€)", type: NUMBER }, { label: "Efecto en la caja final (€)", type: NUMBER }],
    rows: [
      ...lab.descomposicion.efectos.map((effect): SheetCell[] => [effect.etiqueta, effect.efecto_resultado, effect.efecto_caja_final]),
      ["Total", lab.descomposicion.total.resultado, lab.descomposicion.total.caja_final],
    ],
  };

  const notes: SheetCell[][] = [
    [LIMITS_NOTE],
    ...lab.avisos.map((warning): SheetCell[] => [warning]),
    ...scenario.alertas.map((alert): SheetCell[] => [alert.texto]),
  ];

  return [
    summary,
    monthly,
    effects,
    { name: "Palancas", columns: [{ label: "Lo que se ha movido" }], rows: levers.length > 0 ? levers.map((line): SheetCell[] => [line]) : [["Nada: el escenario es igual que el plan"]] },
    { name: "Notas", columns: [{ label: "Avisos y límites" }], rows: notes },
  ];
}

/** De 2 a 3 escenarios, uno por columna; las diferencias son frente a la primera (las da el motor). */
export function compareSheets(compare: Compare, summaries: string[]): SimSheet[] {
  const [reference] = compare.columnas;
  const heads = compare.columnas.map((column, index) => ({ label: index === 0 ? `${column.nombre} (referencia)` : column.nombre, type: NUMBER }));
  const value = (pick: (c: Compare["columnas"][number]) => string): SheetCell[] => compare.columnas.map((column) => pick(column));
  const diff = (key: "ventas" | "resultado" | "caja_minima" | "caja_final"): SheetCell[] => compare.columnas.map((column) => (column.diferencias ? column.diferencias[key] : null));

  const figures: SimSheet = {
    name: "Comparación",
    columns: [{ label: "Concepto" }, ...heads],
    rows: [
      ["Ventas del periodo (€)", ...value((c) => c.indicadores.ventas_total)],
      ["Resultado del periodo (€)", ...value((c) => c.indicadores.resultado_total)],
      ["Caja mínima (€)", ...value((c) => c.indicadores.caja_minima.importe)],
      ["Caja al final (€)", ...value((c) => c.indicadores.caja_final)],
      ["Diferencia de ventas frente a la referencia (€)", ...diff("ventas")],
      ["Diferencia de resultado frente a la referencia (€)", ...diff("resultado")],
      ["Diferencia de resultado frente a la referencia (%)", ...compare.columnas.map((column): SheetCell => column.diferencias?.resultado_pct ?? null)],
      ["Diferencia de caja mínima frente a la referencia (€)", ...diff("caja_minima")],
      ["Diferencia de caja al final frente a la referencia (€)", ...diff("caja_final")],
    ],
  };

  const description: SimSheet = {
    name: "Escenarios",
    columns: [{ label: "Escenario" }, { label: "Qué se ha movido" }, { label: "Meses sin caja" }, { label: "Guardado con el plan actual" }],
    rows: compare.columnas.map((column, index): SheetCell[] => [column.nombre, summaries[index] ?? "", deficitText(column), column.vigente ? "Sí" : "No: el plan cambió después de guardarlo"]),
  };

  const notes: SimSheet = {
    name: "Notas",
    columns: [{ label: "Avisos y límites" }],
    rows: [
      [LIMITS_NOTE],
      [`Todos los escenarios están recalculados con el plan actual; las diferencias son frente a «${reference?.nombre ?? ""}».`],
    ],
  };
  return [figures, description, notes];
}
