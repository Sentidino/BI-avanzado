import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";
import { engineFilters, type CrossKey, type FilterState } from "@/lib/filters";
import type { Unit } from "@/lib/format";
import { catalogInfo, queryMetrics, type QueryResult } from "@/lib/metrics";
import { currentScope, requireModuleData, restricted } from "@/lib/scope";
import { todayInMadrid } from "@/lib/periods";

export type Kpi = {
  id: string;
  nombre: string;
  unidad: Unit;
  sentido: "sube_bueno" | "sube_malo" | "neutro";
  formula: string;
  fotoActual: boolean;
  valor: string | null;
  anterior: string | null;
  variacion: string | null;
  variacionPct: string | null;
  /** Doce meses para la minigráfica. Vacía en las fotos actuales. */
  serie: { mes: string; valor: string | null }[];
};

export type DashboardMeta = {
  ultimaSincronizacion: string | null;
  fiable: boolean;
  periodoComparacion: { desde: string; hasta: string } | null;
};

/** Últimos doce meses hasta el final del periodo, sin pasar del mes en curso. */
export function trailingYear(hasta: string, today: string): { desde: string; hasta: string } {
  const end = hasta < today ? hasta : today;
  const [y, m] = end.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = y * 12 + (m - 1) - 11;
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    desde: `${Math.floor(start / 12)}-${pad((start % 12) + 1)}-01`,
    hasta: `${y}-${pad(m)}-${pad(last)}`,
  };
}

function metaOf(result: QueryResult): DashboardMeta {
  return {
    ultimaSincronizacion: result.metadatos.ultima_sincronizacion,
    fiable: result.metadatos.fiable,
    periodoComparacion: result.metadatos.periodo_comparacion,
  };
}

/** Tarjetas KPI: valor, comparación y evolución de doce meses. Todo sale de POST /query. */
export async function getKpis(
  tenantId: string,
  ids: string[],
  state: FilterState,
  /** Filtros cruzados que admiten todas estas métricas. */
  cross: readonly CrossKey[] = [],
  /** Filtros añadidos a mano, p. ej. un cliente visto como contacto en las métricas contables. */
  extra: Record<string, (number | string)[]> = {},
): Promise<{ kpis: Kpi[]; meta: DashboardMeta }> {
  const filtros = { ...engineFilters(state, cross), ...extra };
  // Qué métricas son fotos de hoy lo dice el catálogo, también para las métricas a medida.
  const SNAPSHOTS = (await catalogInfo(tenantId)).snapshots;
  const flows = ids.filter((id) => !SNAPSHOTS.has(id));
  const snapshots = ids.filter((id) => SNAPSHOTS.has(id));
  const [total, series, photo] = await Promise.all([
    flows.length
      ? queryMetrics(tenantId, { metricas: flows, periodo: state.range, filtros, comparacion: state.comparison })
      : Promise.resolve(null),
    flows.length
      ? queryMetrics(tenantId, {
          metricas: flows,
          periodo: trailingYear(state.range.hasta, todayInMadrid()),
          filtros,
          granularidad: "mes",
        })
      : Promise.resolve(null),
    snapshots.length
      ? queryMetrics(tenantId, { metricas: snapshots, periodo: state.range, filtros })
      : Promise.resolve(null),
  ]);
  const row = total?.filas[0];
  const months = [...(series?.filas ?? [])].sort((a, b) => (a.periodo ?? "").localeCompare(b.periodo ?? ""));
  const kpis = ids.map((id): Kpi => {
    const source = SNAPSHOTS.has(id) ? photo : total;
    const info = source?.metadatos.metricas[id];
    if (!info) throw new EngineError("invalid", `El motor no ha devuelto la métrica ${id}.`);
    const base = { id, nombre: info.nombre, unidad: info.unidad, sentido: info.sentido, formula: info.formula };
    if (SNAPSHOTS.has(id)) {
      return {
        ...base,
        fotoActual: true,
        valor: photo?.filas[0]?.valores[id] ?? null,
        anterior: null,
        variacion: null,
        variacionPct: null,
        serie: [],
      };
    }
    return {
      ...base,
      fotoActual: false,
      valor: row?.valores[id] ?? null,
      anterior: row?.comparacion?.[id] ?? null,
      variacion: row?.variacion?.[id]?.absoluta ?? null,
      variacionPct: row?.variacion?.[id]?.porcentaje ?? null,
      serie: months.map((m) => ({ mes: m.periodo ?? "", valor: m.valores[id] ?? null })),
    };
  });
  const source = total ?? photo;
  if (!source) throw new EngineError("invalid", "No se ha pedido ninguna métrica.");
  return { kpis, meta: metaOf(source) };
}

export type SeriesPoint = { periodo: string; valores: Record<string, string | null> };

/** Evolución de una o varias métricas con la granularidad elegida. */
export async function getSeries(
  tenantId: string,
  ids: string[],
  state: FilterState,
  options: {
    range?: { desde: string; hasta: string };
    cross?: readonly CrossKey[];
    extra?: Record<string, (number | string)[]>;
  } = {},
): Promise<{ puntos: SeriesPoint[]; metricas: QueryResult["metadatos"]["metricas"] }> {
  const result = await queryMetrics(tenantId, {
    metricas: ids,
    periodo: options.range ?? state.range,
    filtros: { ...engineFilters(state, options.cross), ...options.extra },
    granularidad: state.grain,
  });
  const puntos = result.filas
    .filter((row) => row.periodo !== null)
    .map((row) => ({ periodo: row.periodo as string, valores: row.valores }))
    .sort((a, b) => a.periodo.localeCompare(b.periodo));
  return { puntos, metricas: result.metadatos.metricas };
}

export type BreakdownRow = { id: string; nombre: string; valor: string; anterior: string | null };

/** Una métrica repartida por una dimensión, de mayor a menor. */
export async function getBreakdown(
  tenantId: string,
  metric: string,
  dimension: string,
  state: FilterState,
  options: { cross?: readonly CrossKey[]; limit?: number; compare?: boolean } = {},
): Promise<BreakdownRow[]> {
  const result = await queryMetrics(tenantId, {
    metricas: [metric],
    dimensiones: [dimension],
    periodo: state.range,
    filtros: engineFilters(state, options.cross),
    ...(options.compare ? { comparacion: state.comparison } : {}),
    orden: { por: metric, sentido: "desc" },
    limite: options.limit ?? 50,
  });
  return result.filas
    .map((row) => ({
      id: String(row.dimensiones[dimension]?.id ?? ""),
      nombre: row.dimensiones[dimension]?.nombre ?? "—",
      valor: row.valores[metric] ?? "0",
      anterior: row.comparacion?.[metric] ?? null,
    }))
    .filter((row) => Number(row.valor) !== 0);
}

/** Valores de varias métricas en el periodo, sin desglose. */
export async function getTotals(
  tenantId: string,
  ids: string[],
  state: FilterState,
): Promise<Record<string, string | null>> {
  const result = await queryMetrics(tenantId, {
    metricas: ids,
    periodo: state.range,
    filtros: engineFilters(state),
  });
  return result.filas[0]?.valores ?? {};
}

// --- Detalle de apuntes -----------------------------------------------------------------------

const entrySchema = z.object({
  apunte_id: z.number(),
  asiento_id: z.number().nullable(),
  asiento: z.string().nullable(),
  fecha: z.string(),
  cuenta_codigo: z.string().nullable(),
  cuenta: z.string().nullable(),
  linea: z.string().nullable(),
  linea_nombre: z.string().nullable(),
  contacto_id: z.number().nullable(),
  contacto: z.string().nullable(),
  concepto: z.string().nullable(),
  debe: z.string(),
  haber: z.string(),
  saldo: z.string(),
  empresa: z.string().nullable(),
  url_odoo: z.string().nullable(),
});

const entriesSchema = z.object({
  filas: z.array(entrySchema),
  total: z.object({ filas: z.number(), debe: z.string(), haber: z.string(), saldo: z.string() }),
  metadatos: z.object({ limite: z.number(), desplazamiento: z.number(), truncado: z.boolean() }),
});

export type Entry = z.infer<typeof entrySchema>;
export type Entries = z.infer<typeof entriesSchema>;

export type EntriesRequest = {
  periodo: { desde: string; hasta: string };
  filtros: Record<string, (number | string)[]>;
  busqueda?: string;
  orden?: "fecha" | "importe" | "cuenta" | "contacto";
  sentido?: "asc" | "desc";
  limite?: number;
  desplazamiento?: number;
};

export async function getEntries(tenantId: string, request: EntriesRequest): Promise<Entries> {
  await requireModuleData("finanzas");
  // Los apuntes contables no se pueden limitar a la cartera de un comercial.
  if ((await currentScope()).comercial) throw restricted();
  const parsed = entriesSchema.safeParse(
    await engineFetch("/reports/entries", { method: "POST", tenantId, body: request, timeoutMs: 25_000 }),
  );
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto un detalle con formato inesperado.");
  return parsed.data;
}

// --- Detalle de facturas ---------------------------------------------------------------------

const invoiceSchema = z.object({
  factura_id: z.number(),
  numero: z.string().nullable(),
  rectificativa: z.boolean(),
  fecha: z.string().nullable(),
  vencimiento: z.string().nullable(),
  contacto_id: z.number().nullable(),
  contacto: z.string().nullable(),
  comercial: z.string().nullable(),
  base: z.string(),
  total: z.string(),
  pendiente: z.string(),
  dias_vencida: z.number(),
  url_odoo: z.string().nullable(),
});

const invoicesSchema = z.object({
  filas: z.array(invoiceSchema),
  total: z.object({ filas: z.number(), base: z.string(), total: z.string(), pendiente: z.string() }),
  metadatos: z.object({ limite: z.number(), desplazamiento: z.number(), truncado: z.boolean() }),
});

export type Invoice = z.infer<typeof invoiceSchema>;
export type Invoices = z.infer<typeof invoicesSchema>;

export const AGING_BUCKETS = ["0_no_vencido", "1_0_30", "2_31_60", "3_61_90", "4_mas_90"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

export type InvoicesRequest = {
  tipo: "venta" | "compra";
  periodo: { desde: string; hasta: string };
  pendientes?: boolean;
  filtros: Record<string, number[]>;
  /** Tramos de antigüedad del vencimiento, respecto a hoy. */
  tramos?: AgingBucket[];
  busqueda?: string;
  orden?: "fecha" | "vencimiento" | "importe" | "pendiente" | "contacto";
  sentido?: "asc" | "desc";
  limite?: number;
  desplazamiento?: number;
};

/** Filtros de facturas con el comercial del usuario, si solo ve su cartera. */
async function invoiceScope(filtros: Record<string, number[]>): Promise<Record<string, number[]>> {
  await requireModuleData("finanzas");
  const scope = await currentScope();
  return scope.comercial ? { ...filtros, comercial: [scope.comercial] } : filtros;
}

export async function getInvoices(tenantId: string, request: InvoicesRequest): Promise<Invoices> {
  const body = { ...request, filtros: await invoiceScope(request.filtros) };
  const parsed = invoicesSchema.safeParse(
    await engineFetch("/reports/invoices", { method: "POST", tenantId, body, timeoutMs: 25_000 }),
  );
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto facturas con formato inesperado.");
  return parsed.data;
}

const pendingSchema = z.object({
  tipo: z.enum(["venta", "compra"]),
  total: z.object({
    facturas: z.number(),
    pendiente: z.string(),
    vencido: z.string(),
    facturas_vencidas: z.number(),
    vence_en_7_dias: z.string(),
    facturas_en_7_dias: z.number(),
    contactos: z.number(),
    max_dias_vencida: z.number(),
  }),
  tramos: z.array(z.object({ id: z.enum(AGING_BUCKETS), nombre: z.string(), pendiente: z.string(), facturas: z.number() })),
  contactos: z.array(
    z.object({
      id: z.number().nullable(),
      nombre: z.string(),
      pendiente: z.string(),
      vencido: z.string(),
      facturas: z.number(),
      max_dias_vencida: z.number(),
    }),
  ),
});

export type PendingSummary = z.infer<typeof pendingSchema>;

/** Foto de hoy de lo pendiente de cobro o de pago: totales, antigüedad y contactos. */
export async function getPendingSummary(
  tenantId: string,
  request: { tipo: "venta" | "compra"; filtros: Record<string, number[]>; tramos?: AgingBucket[]; contactos?: number },
): Promise<PendingSummary> {
  const body = { ...request, filtros: await invoiceScope(request.filtros) };
  const parsed = pendingSchema.safeParse(
    await engineFetch("/reports/pending-invoices", { method: "POST", tenantId, body, timeoutMs: 25_000 }),
  );
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto un resumen de pendientes con formato inesperado.");
  return parsed.data;
}

const companiesSchema = z.array(z.object({ id: z.number(), nombre: z.string(), moneda: z.string().nullable() }));

export async function getCompanies(tenantId: string): Promise<{ id: number; nombre: string }[]> {
  const parsed = companiesSchema.safeParse(await engineFetch("/reports/companies", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto empresas con formato inesperado.");
  return parsed.data;
}

/** Primer y último día del periodo de una gráfica, para profundizar en él. */
export function bucketRange(periodo: string, grain: "mes" | "trimestre" | "anio"): { desde: string; hasta: string } {
  const [y, m] = periodo.split("-").map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  const last = (month: number) => new Date(Date.UTC(y, month, 0)).getUTCDate();
  if (grain === "anio") return { desde: `${y}-01-01`, hasta: `${y}-12-31` };
  if (grain === "trimestre") {
    const start = m - ((m - 1) % 3);
    return { desde: `${y}-${pad(start)}-01`, hasta: `${y}-${pad(start + 2)}-${last(start + 2)}` };
  }
  return { desde: `${y}-${pad(m)}-01`, hasta: `${y}-${pad(m)}-${last(m)}` };
}

/** Rango de una gráfica de evolución según el detalle elegido, sin pasar del mes en curso. */
export function trendRange(state: FilterState, today: string): { desde: string; hasta: string } {
  const endYear = Number(state.range.hasta.slice(0, 4));
  const monthEnd = trailingYear(today, today).hasta;
  const cap = (hasta: string) => (hasta > monthEnd ? monthEnd : hasta);
  if (state.grain === "anio") return { desde: `${endYear - 2}-01-01`, hasta: cap(`${endYear}-12-31`) };
  if (state.grain === "trimestre") {
    return { desde: `${state.range.desde.slice(0, 4)}-01-01`, hasta: cap(`${endYear}-12-31`) };
  }
  const months =
    (endYear - Number(state.range.desde.slice(0, 4))) * 12 +
    Number(state.range.hasta.slice(5, 7)) -
    Number(state.range.desde.slice(5, 7)) +
    1;
  if (months < 3) return trailingYear(state.range.hasta, today);
  return { desde: state.range.desde, hasta: cap(state.range.hasta) };
}
