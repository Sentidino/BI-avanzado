/**
 * Gráficas de los informes del CRM (CRM-2): Previsión de cierre, Ganadas y perdidas, Origen y
 * Velocidad. Sin acceso a datos, para probarlo. Las tablas las calcula el motor; aquí solo se eligen
 * las que se dibujan y se pasan a número en el último momento, para pintar. Nunca se calcula una cifra
 * nueva: lo que no hay es «No evaluable», no un cero.
 */
import type { ForecastBar } from "@/components/crm/charts";
import type { ReportId, ReportTable } from "@/lib/crm-reports";
import { formatDays, formatEuros, formatInteger, formatPercent } from "@/lib/format";

export type TableData = { columns: string[]; rows: (string | null)[][] };
export type BoxUnit = "days" | "percent";
export type BoxRow = { nombre: string; n: number; min: number | null; q1: number | null; mediana: number | null; q3: number | null; max: number | null };

type Base = { id: string; title: string; description: string; table: TableData };
export type ChartSpec =
  | (Base & { kind: "forecast"; windows: ForecastBar[] })
  | (Base & { kind: "box"; unit: BoxUnit; rows: BoxRow[] })
  | (Base & { kind: "heat"; days: string[]; slots: string[]; cells: [number, number, number][]; max: number });

/** Un valor del motor (cadena decimal o número) a número, solo para dibujar. null si no hay. */
export function toNumber(cell: unknown): number | null {
  if (cell === null || cell === undefined || cell === "") return null;
  const value = typeof cell === "number" ? cell : typeof cell === "string" ? Number(cell) : Number.NaN;
  return Number.isFinite(value) ? value : null;
}

const asText = (cell: unknown): string => (typeof cell === "string" ? cell : typeof cell === "number" ? String(cell) : "");
const money = (cell: unknown, empty: string): string => (toNumber(cell) === null ? empty : formatEuros(asText(cell)));

/** La caja de una fila se puede dibujar con casos y los cinco valores. */
export const drawable = (row: BoxRow): boolean => row.n > 0 && [row.min, row.q1, row.mediana, row.q3, row.max].every((value) => value !== null);

/** Cuartiles de cada fila de una tabla de distribución del motor. */
export function boxRows(table: ReportTable | undefined, nameKey: string, countKey: string): BoxRow[] {
  return (table?.filas ?? []).map((row) => ({
    nombre: asText(row[nameKey]),
    n: toNumber(row[countKey]) ?? 0,
    min: toNumber(row.minimo),
    q1: toNumber(row.q1),
    mediana: toNumber(row.mediana),
    q3: toNumber(row.q3),
    max: toNumber(row.maximo),
  }));
}

function boxSpec(id: string, title: string, description: string, unit: BoxUnit, group: string, rows: BoxRow[]): ChartSpec | null {
  if (rows.length === 0) return null;
  const show = (value: number | null) => (value === null ? "No evaluable" : unit === "days" ? formatDays(value) : formatPercent(value * 100));
  const small = rows.some((row) => row.n > 0 && row.n < 5);
  return {
    kind: "box",
    id,
    title,
    description: `${description}${small ? " Hay grupos con menos de cinco casos: la caja no es concluyente." : ""}`,
    unit,
    rows,
    table: {
      columns: [group, "Casos", "Mínimo", "Primer cuartil", "Mediana", "Tercer cuartil", "Máximo"],
      rows: rows.map((row) => [row.nombre, formatInteger(row.n), show(row.min), show(row.q1), show(row.mediana), show(row.q3), show(row.max)]),
    },
  };
}

const BOX_HELP = "La caja va del primer al tercer cuartil, la línea es la mediana y los bigotes llegan al mínimo y al máximo.";

function forecastSpec(table: ReportTable | undefined): ChartSpec | null {
  if (!table || table.filas.length === 0) return null;
  const windows: ForecastBar[] = table.filas.map((row) => ({
    nombre: asText(row.metodo),
    contratado: toNumber(row.contratado) === null ? null : asText(row.contratado),
    ponderado: toNumber(row.pendiente) === null ? null : asText(row.pendiente),
    objetivo: toNumber(row.objetivo) === null ? null : asText(row.objetivo),
    cobertura: toNumber(row.cobertura) === null ? null : asText(row.cobertura),
  }));
  return {
    kind: "forecast",
    id: "previsiones-objetivo",
    title: "Las cuatro previsiones frente al objetivo",
    description: "Contratado y pendiente ponderado apilados; el contorno discontinuo es el objetivo. Sin objetivo, no se dibuja meta.",
    windows,
    table: {
      columns: ["Método", "Contratado", "Pendiente ponderado", "Previsión", "Objetivo", "Cobertura"],
      rows: table.filas.map((row) => [
        asText(row.metodo),
        money(row.contratado, "No evaluable"),
        money(row.pendiente, "No evaluable"),
        money(row.prevision, "No evaluable"),
        money(row.objetivo, "Sin objetivo"),
        toNumber(row.cobertura) === null ? "No evaluable" : formatPercent(Number(row.cobertura) * 100),
      ]),
    },
  };
}

function heatSpec(table: ReportTable | undefined): ChartSpec | null {
  if (!table || table.filas.length === 0) return null;
  const slotColumns = table.columnas.filter((column) => column.id !== "dia" && column.id !== "total");
  const days = table.filas.map((row) => asText(row.dia));
  const cells: [number, number, number][] = [];
  table.filas.forEach((row, y) => slotColumns.forEach((column, x) => cells.push([x, y, toNumber(row[column.id]) ?? 0])));
  const max = Math.max(0, ...cells.map((cell) => cell[2]));
  return {
    kind: "heat",
    id: "cuando-entran",
    title: "Mapa de calor de las consultas por día y franja",
    description: "Consultas de los últimos 12 meses por día de la semana y franja horaria (hora de Madrid). Más oscuro, más consultas. Son cinco franjas, no las 24 horas.",
    days,
    slots: slotColumns.map((column) => column.label),
    cells,
    max,
    table: {
      columns: ["Día", ...slotColumns.map((column) => column.label), "Total"],
      rows: table.filas.map((row) => [asText(row.dia), ...slotColumns.map((column) => formatInteger(toNumber(row[column.id]) ?? 0)), formatInteger(toNumber(row.total) ?? 0)]),
    },
  };
}

/** Las gráficas de un informe, con las tablas que el motor ha devuelto. Un informe sin gráficas, vacío. */
export function chartsFor(informe: ReportId, tables: ReportTable[]): ChartSpec[] {
  const table = (id: string) => tables.find((item) => item.id === id);
  const specs: (ChartSpec | null)[] = [];
  switch (informe) {
    case "cierre":
      specs.push(
        forecastSpec(table("previsiones")),
        boxSpec("probabilidad-metodo", "Reparto de la probabilidad por método", `Cómo reparte cada método la probabilidad entre las oportunidades con cierre previsto en el periodo. ${BOX_HELP}`, "percent", "Método", boxRows(table("probabilidades"), "metodo", "oportunidades")),
      );
      break;
    case "ganadas":
      specs.push(boxSpec("ciclo-ganadas-perdidas", "Diagrama de caja del ciclo: ganadas y perdidas", `Días desde la creación hasta el cierre. ${BOX_HELP}`, "days", "Grupo", boxRows(table("ciclo"), "grupo", "oportunidades")));
      break;
    case "origen":
      specs.push(heatSpec(table("cuando_entran")));
      break;
    case "velocidad":
      specs.push(boxSpec("ciclo-ventanas", "Diagrama de caja del ciclo de las ganadas", `Días desde la creación hasta el cierre en los últimos 12 meses y en los 12 anteriores. ${BOX_HELP}`, "days", "Ventana", boxRows(table("ciclo"), "ventana", "ganadas")));
      break;
    default:
      break;
  }
  return specs.filter((spec): spec is ChartSpec => spec !== null);
}
