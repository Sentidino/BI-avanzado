/**
 * Presupuesto aprobado y desviaciones (SIM-8b): forma de lo que devuelve el motor, filas para Excel y
 * fechas de corte. Sin acceso a datos, para poder probarlo.
 *
 * Aquí **no se calcula ninguna cifra de negocio** (regla 3 de CLAUDE.md): la desviación, su
 * porcentaje, si es favorable, las frases y la previsión actualizada las calcula el motor con
 * `Decimal`. La web solo les da formato y las ordena.
 */
import { z } from "zod";

import { formatMonthYearShort, formatPercent } from "@/lib/format";
import type { SimSheet } from "@/lib/simulador-export";
import { SIM_LABEL } from "@/lib/simulador-export";
import { signedEuros } from "@/lib/simulador-lab";

const money = z.string().regex(/^-?\d+(\.\d+)?$/);
const gap = z.object({
  presupuesto: money,
  real: money,
  desviacion: money,
  desviacion_pct: money.nullable(),
  favorable: z.boolean().nullable(),
});
export type Gap = z.infer<typeof gap>;

const company = z.object({ id: z.number().int(), nombre: z.string().nullable() });

export const budgetSchema = z.discriminatedUnion("aprobado", [
  z.object({ aprobado: z.literal(false), etiqueta: z.string() }),
  z.object({
    aprobado: z.literal(true),
    etiqueta: z.string(),
    aprobado_en: z.string(),
    aprobado_por: z.string().nullable(),
    empresa: company,
    periodo: z.object({ anio: z.number().int(), mes_inicio: z.number().int(), horizonte: z.number().int() }),
    meses: z.array(z.string()),
    mensual: z.record(z.string(), z.array(money)),
    totales: z.record(z.string(), money),
  }),
]);
export type Budget = z.infer<typeof budgetSchema>;

const block = z.object({
  clave: z.string(),
  etiqueta: z.string(),
  sentido: z.enum(["mas_es_mejor", "menos_es_mejor"]),
  meses: z.array(gap.extend({ mes: z.string() })),
  acumulado: gap,
});
export type Block = z.infer<typeof block>;

const figures = z.object({ ventas: money, coste_ventas: money, margen_bruto: money, personal: money, gastos: money, ebitda: money });

const forecast = z.object({
  meses: z.array(figures.extend({ mes: z.string(), origen: z.enum(["real", "presupuesto"]) })),
  totales: z.object({ presupuesto: figures, prevision: figures, diferencia: figures }),
  nota: z.string(),
});
export type Forecast = z.infer<typeof forecast>;

export const variancesSchema = z.object({
  etiqueta: z.string(),
  plan_id: z.number().int(),
  empresa: company,
  corte: z.string(),
  meses_totales: z.number().int(),
  meses_cerrados: z.number().int(),
  ultimo_mes_cerrado: z.string().nullable(),
  no_se_compara: z.string(),
  sin_datos: z.boolean(),
  motivo: z.string().nullable(),
  bloques: z.array(block),
  frases: z.array(z.string()),
  avisos: z.array(z.string()),
  prevision_actualizada: forecast.nullable(),
});
export type Variances = z.infer<typeof variancesSchema>;

export const FORECAST_COLUMNS: { key: keyof z.infer<typeof figures>; label: string }[] = [
  { key: "ventas", label: "Ventas" },
  { key: "coste_ventas", label: "Coste de ventas" },
  { key: "margen_bruto", label: "Margen bruto" },
  { key: "personal", label: "Personal" },
  { key: "gastos", label: "Gastos fijos" },
  { key: "ebitda", label: "Resultado de explotación" },
];

// ----------------------------------------------------------------------------------- lectura

/** «+1.500 € (+25,0 %)»: con signo explícito, para no depender solo del color. */
export function gapText(value: Gap): string {
  const pct = value.desviacion_pct === null ? "" : ` (${Number(value.desviacion_pct) > 0 ? "+" : ""}${formatPercent(value.desviacion_pct)})`;
  return `${signedEuros(value.desviacion)}${pct}`;
}

/** La valoración de una desviación, en palabras: «A tu favor», «En tu contra» o «Justo lo presupuestado». */
export function verdict(value: Gap): string {
  return value.favorable === null ? "Justo lo presupuestado" : value.favorable ? "A tu favor" : "En tu contra";
}

/** Último día de un mes «AAAA-MM» (para el corte). Solo calendario, sin cifras de negocio. */
export function monthEnd(month: string): string {
  const year = Number(month.slice(0, 4));
  const number = Number(month.slice(5, 7));
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
}

/** Los meses del presupuesto que ya han terminado a `today` (AAAA-MM-DD), cada uno con su corte. */
export function cutOptions(months: string[], today: string): { month: string; cut: string }[] {
  return months.map((month) => ({ month, cut: monthEnd(month) })).filter((option) => option.cut <= today);
}

// ------------------------------------------------------------------------------------- Excel

/** Las hojas del Excel de las desviaciones, con las cifras y las frases tal como las dio el motor. */
export function budgetSheets(variances: Variances): SimSheet[] {
  const notes: string[] = [...variances.frases, ...variances.avisos, variances.no_se_compara];
  if (variances.prevision_actualizada) notes.push(variances.prevision_actualizada.nota);
  if (variances.motivo) notes.unshift(variances.motivo);
  const noteSheet: SimSheet = { name: "Notas", columns: [{ label: "En pocas palabras, avisos y límites" }], rows: notes.map((line) => [line]) };
  if (variances.sin_datos) return [noteSheet];

  const summary: SimSheet = {
    name: "Resumen",
    columns: [{ label: "Bloque" }, { label: "Presupuesto (€)", type: "number" }, { label: "Real (€)", type: "number" }, { label: "Desviación (€)", type: "number" }, { label: "Desviación (%)", type: "number" }, { label: "Valoración" }],
    rows: variances.bloques.map((b) => [b.etiqueta, b.acumulado.presupuesto, b.acumulado.real, b.acumulado.desviacion, b.acumulado.desviacion_pct, verdict(b.acumulado)]),
  };
  const monthly: SimSheet = {
    name: "Mes a mes",
    columns: [{ label: "Mes" }, { label: "Bloque" }, { label: "Presupuesto (€)", type: "number" }, { label: "Real (€)", type: "number" }, { label: "Desviación (€)", type: "number" }, { label: "Desviación (%)", type: "number" }, { label: "Valoración" }],
    rows: variances.bloques.flatMap((b) => b.meses.map((m) => [formatMonthYearShort(m.mes), b.etiqueta, m.presupuesto, m.real, m.desviacion, m.desviacion_pct, verdict(m)])),
  };
  const sheets = [summary, monthly];
  const prevision = variances.prevision_actualizada;
  if (prevision) {
    const columns = [{ label: "Mes" }, { label: "Origen" }, ...FORECAST_COLUMNS.map((c) => ({ label: `${c.label} (€)`, type: "number" as const }))];
    const row = (label: string, origin: string, values: Record<string, string>) => [label, origin, ...FORECAST_COLUMNS.map((c) => values[c.key] ?? null)];
    sheets.push({
      name: "Previsión actualizada",
      columns,
      rows: [
        ...prevision.meses.map((m) => row(formatMonthYearShort(m.mes), m.origen === "real" ? "Real" : "Presupuesto", m)),
        row("Total del presupuesto", "", prevision.totales.presupuesto),
        row("Total de la previsión", "", prevision.totales.prevision),
        row("Diferencia", "", prevision.totales.diferencia),
      ],
    });
  }
  return [...sheets, noteSheet];
}

export const BUDGET_LABEL = SIM_LABEL;
