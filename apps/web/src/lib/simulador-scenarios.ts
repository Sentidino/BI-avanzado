/**
 * Escenarios guardados del simulador (SIM-6b-b): forma de lo que devuelve el motor, paso de las
 * palancas guardadas a las del laboratorio y filas de la comparación. Sin acceso a datos, para
 * poder probarlo.
 *
 * Aquí **no se calcula ninguna cifra de negocio** (regla 3 de CLAUDE.md): el resultado, la caja y
 * las diferencias entre escenarios las calcula el motor con `Decimal`. Lo único que se hace con
 * los números es darles formato y ordenarlos en filas.
 */
import { z } from "zod";

import { formatMonthYearShort, formatPercent } from "@/lib/format";
import { labDifferences, labIndicators, NO_LEVERS, type LabEvent, type Levers } from "@/lib/simulador-lab";

export const scenarioSchema = z.object({
  id: z.number().int(),
  plan_id: z.number().int(),
  nombre: z.string(),
  // El motor valida las palancas enteras; aquí solo se leen para abrirlas en el laboratorio.
  palancas: z.record(z.string(), z.unknown()),
  resultado_guardado: labIndicators,
  vigente: z.boolean(),
  creado: z.string(),
  creado_por: z.string().nullable(),
});
export type Scenario = z.infer<typeof scenarioSchema>;

export const scenarioListSchema = z.object({
  etiqueta: z.string(),
  maximo: z.number().int(),
  es_mio: z.boolean(),
  con_contenido: z.boolean(),
  escenarios: z.array(scenarioSchema),
});
export type ScenarioList = z.infer<typeof scenarioListSchema>;

export const compareSchema = z.object({
  plan_id: z.number().int(),
  etiqueta: z.string(),
  columnas: z.array(
    z.object({
      id: z.number().int(),
      nombre: z.string(),
      palancas: z.record(z.string(), z.unknown()),
      vigente: z.boolean(),
      indicadores: labIndicators,
      diferencias: labDifferences.nullable(),
    }),
  ),
});
export type Compare = z.infer<typeof compareSchema>;

export const MIN_COMPARE = 2;
export const MAX_COMPARE = 3;
export const MIN_MARGIN = 1;
export const MAX_MARGIN = 50;
export const DEFAULT_MARGIN = 10;
export const MAX_NAME = 80;

// ------------------------------------------------------------------ de lo guardado al laboratorio

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null);
const num = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
};
const str = (value: unknown): string => (typeof value === "string" ? value : "");

function eventFrom(raw: unknown, index: number): LabEvent | null {
  const e = obj(raw);
  if (!e) return null;
  const id = `g${index}`;
  const item = obj(e.item);
  switch (e.tipo) {
    case "perdida_ventas": {
      const pct = num(e.pct);
      const month = num(e.desde_mes);
      if (pct === null || month === null) return null;
      return { id, tipo: "perdida_ventas", linea: typeof e.linea === "string" ? e.linea : null, pct, desde_mes: month };
    }
    case "gasto_unico": {
      const amount = num(e.importe);
      const month = num(e.mes);
      if (amount === null || month === null) return null;
      return { id, tipo: "gasto_unico", nombre: str(e.nombre), importe: amount, mes: month };
    }
    case "capex": {
      const amount = num(item?.importe);
      const month = num(item?.mes);
      const life = num(item?.vida_util_meses);
      if (!item || amount === null || month === null || life === null) return null;
      return { id, tipo: "capex", nombre: str(item.nombre), importe: amount, mes: month, vida_util_meses: life };
    }
    case "prestamo": {
      const amount = num(item?.importe);
      const month = num(item?.mes_disposicion);
      const rate = num(item?.tipo_interes_pct);
      const term = num(item?.plazo_meses);
      if (!item || amount === null || month === null || rate === null || term === null) return null;
      return { id, tipo: "prestamo", nombre: str(item.nombre), importe: amount, mes: month, interes_pct: rate, plazo_meses: term };
    }
    case "puesto_nuevo": {
      const position = obj(e.puesto);
      const people = num(position?.personas);
      const pay = num(position?.sueldo_bruto_anual);
      const month = num(position?.desde_mes);
      if (!position || people === null || pay === null || month === null) return null;
      return { id, tipo: "puesto_nuevo", nombre: str(position.nombre), personas: people, sueldo: pay, mes: month };
    }
    case "baja_puesto": {
      const month = num(e.desde_mes);
      if (typeof e.puesto !== "string" || month === null) return null;
      return { id, tipo: "baja_puesto", puesto: e.puesto, mes: month };
    }
    default:
      return null;
  }
}

/**
 * Las palancas con las que se guardó un escenario, tal como las pide el laboratorio. `null` si
 * alguna no se puede representar en pantalla (una subida por proveedor concreto, por ejemplo):
 * el escenario sigue ahí y se puede comparar, pero no se abre para moverlo.
 */
export function fromPalancas(raw: Record<string, unknown>): Levers | null {
  const levers: Levers = { ...NO_LEVERS, sucesos: [] };
  const read = (key: string): number | null => (raw[key] === undefined ? 0 : num(raw[key]));
  const volume = read("volumen_pct");
  const price = read("precio_pct");
  const staff = read("personal_pct");
  const fixed = read("gastos_fijos_pct");
  if (volume === null || price === null || staff === null || fixed === null) return null;
  levers.volumen = volume;
  levers.precio = price;
  levers.personal = staff;
  levers.gastos = fixed;

  const rises = Array.isArray(raw.proveedores) ? raw.proveedores : [];
  if (rises.length > 1) return null;
  if (rises.length === 1) {
    const rise = obj(rises[0]);
    const pct = num(rise?.pct);
    const from = num(rise?.desde_mes);
    if (!rise || rise.proveedor || pct === null || from === null) return null;
    levers.proveedores = pct;
    levers.proveedoresDesde = from;
  }

  for (const [key, field] of [["dias_cobro", "diasCobro"], ["dias_pago", "diasPago"]] as const) {
    if (raw[key] === null || raw[key] === undefined) continue;
    const days = num(raw[key]);
    if (days === null) return null;
    levers[field] = days;
  }

  const events = Array.isArray(raw.sucesos) ? raw.sucesos : [];
  for (const [index, item] of events.entries()) {
    const event = eventFrom(item, index);
    if (!event) return null;
    levers.sucesos.push(event);
  }
  return levers;
}

// ----------------------------------------------------------------------------------- lectura

const signed = (value: number): string => `${value > 0 ? "+" : ""}${formatPercent(value)}`;

/** Las palancas movidas, una por línea y con signo. Los sucesos se describen aparte (cada uno con su texto). */
export function leverLines(levers: Levers, months: string[] = []): string[] {
  const lines: string[] = [];
  if (levers.volumen !== 0) lines.push(`Volumen ${signed(levers.volumen)}`);
  if (levers.precio !== 0) lines.push(`Precio ${signed(levers.precio)}`);
  if (levers.proveedores !== 0) {
    const from = months[levers.proveedoresDesde - 1];
    lines.push(`Proveedores ${signed(levers.proveedores)}${from ? ` desde ${formatMonthYearShort(from)}` : ""}`);
  }
  if (levers.personal !== 0) lines.push(`Personal ${signed(levers.personal)}`);
  if (levers.gastos !== 0) lines.push(`Gastos fijos ${signed(levers.gastos)}`);
  if (levers.diasCobro !== null) lines.push(`Cobro a ${levers.diasCobro} días`);
  if (levers.diasPago !== null) lines.push(`Pago a ${levers.diasPago} días`);
  return lines;
}

/** Lo que se movió en un escenario, en pocas palabras, para su fila de la lista. */
export function leversSummary(levers: Levers, months: string[] = []): string {
  const parts = leverLines(levers, months);
  if (levers.sucesos.length > 0) parts.push(`${levers.sucesos.length} suceso${levers.sucesos.length > 1 ? "s" : ""}`);
  return parts.length > 0 ? parts.join(" · ") : "Sin tocar nada: es el plan tal cual";
}

/** Para escenarios que no se pueden abrir: el resumen sale de las palancas crudas. */
export function rawSummary(raw: Record<string, unknown>, months: string[] = []): string {
  const levers = fromPalancas(raw);
  return levers ? leversSummary(levers, months) : "Con palancas que no se pueden mostrar aquí";
}

export type CompareCell = { value: string; diff: string | null; diffPct: string | null };
export type CompareRow = { id: "ventas" | "resultado" | "caja_minima" | "caja_final"; label: string; cells: CompareCell[] };

/** Las filas de la tabla comparativa: cada cifra y su diferencia frente a la primera columna. */
export function compareRows(compare: Compare): CompareRow[] {
  const make = (id: CompareRow["id"], label: string, value: (c: Compare["columnas"][number]) => string): CompareRow => ({
    id,
    label,
    cells: compare.columnas.map((column) => ({
      value: value(column),
      diff: column.diferencias ? column.diferencias[id] : null,
      diffPct: id === "resultado" && column.diferencias ? column.diferencias.resultado_pct : null,
    })),
  });
  return [
    make("ventas", "Ventas del periodo", (c) => c.indicadores.ventas_total),
    make("resultado", "Resultado del periodo", (c) => c.indicadores.resultado_total),
    make("caja_minima", "Caja mínima", (c) => c.indicadores.caja_minima.importe),
    make("caja_final", "Caja al final", (c) => c.indicadores.caja_final),
  ];
}

/** «Mes de la caja mínima» y meses en déficit de cada columna, en texto. */
export function deficitText(column: Compare["columnas"][number]): string {
  const months = column.indicadores.meses_en_deficit;
  if (months.length === 0) return "Ninguno";
  return `${months.length} mes${months.length > 1 ? "es" : ""}, desde ${formatMonthYearShort(months[0] as string)}`;
}

/** El nombre es obligatorio, hasta 80 letras. El motor lo vuelve a validar. */
export function checkName(raw: string): string | null {
  const name = raw.split(/\s+/).filter(Boolean).join(" ");
  if (!name) return "Ponle un nombre al escenario.";
  if (name.length > MAX_NAME) return `El nombre es demasiado largo (máximo ${MAX_NAME} letras).`;
  return null;
}

/** El margen de los tres rápidos: de 1 a 50, como mucho con un decimal. */
export function checkMargin(raw: string): { value: number } | { error: string } {
  const value = Number(raw.replace(",", "."));
  if (raw.trim() === "" || !Number.isFinite(value) || value < MIN_MARGIN || value > MAX_MARGIN) return { error: `El margen tiene que estar entre el ${MIN_MARGIN} % y el ${MAX_MARGIN} %.` };
  return { value: Math.round(value * 10) / 10 };
}
