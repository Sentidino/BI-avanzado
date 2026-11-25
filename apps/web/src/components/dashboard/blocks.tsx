import Link from "next/link";

import { ChartCard } from "@/components/cashflow/chart-card";
import { HBarChart, type HBarRow } from "@/components/cashflow/charts";
import { TrendChart, type TrendSeries } from "@/components/dashboard/trend-chart";
import { bucketRange, type BreakdownRow, type SeriesPoint } from "@/lib/dashboard";
import { filterHref, GRAINS, type CrossKey, type FilterState } from "@/lib/filters";
import { formatEurosExact, formatPercent, formatPeriodLong, formatValue, type Unit } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Ranking en barras horizontales. Un clic filtra la página por esa barra; otro clic lo quita. */
export function BarsCard({
  title,
  description,
  rows,
  column,
  empty,
  path,
  state,
  cross,
  clears = [],
  hash,
  totalLabel = "Sobre lo mostrado",
  toolbar,
}: {
  title: string;
  description: string;
  rows: BreakdownRow[];
  /** Cabecera de la primera columna en la vista de tabla. */
  column: string;
  empty: string;
  path: string;
  state: FilterState;
  /** Dimensión por la que filtra el clic. Sin ella, las barras no son pulsables. */
  cross?: CrossKey;
  /** Filtros que dejan de tener sentido al cambiar este. */
  clears?: CrossKey[];
  hash?: string;
  totalLabel?: string;
  toolbar?: React.ReactNode;
}) {
  const active = cross ? state.cross[cross] : undefined;
  const bars: HBarRow[] = rows.map((row) => ({
    nombre: row.nombre,
    valor: row.valor,
    tone: 1 as const,
    selected: active === row.id,
    href:
      cross && row.id
        ? filterHref(path, state, {
            cross: {
              [cross]: active === row.id ? null : row.id,
              ...Object.fromEntries(clears.map((key) => [key, null])),
            },
            hash,
          })
        : undefined,
  }));
  return (
    <ChartCard
      title={title}
      description={description}
      toolbar={toolbar}
      table={{ columns: [column, "Importe"], rows: rows.map((row) => [row.nombre, formatEurosExact(row.valor)]) }}
    >
      {bars.length ? (
        <HBarChart rows={bars} label={title} totalLabel={totalLabel} />
      ) : (
        <p className="py-6 text-sm text-muted-foreground">{empty}</p>
      )}
    </ChartCard>
  );
}

/** Evolución con selector de detalle. Un clic en un periodo baja un nivel: año, trimestre, mes. */
export function TrendCard({
  id = "evolucion",
  title,
  description,
  points,
  series,
  unit,
  path,
  state,
  bottom = "evolucion",
}: {
  id?: string;
  title: string;
  description: string;
  points: SeriesPoint[];
  series: TrendSeries[];
  unit: Unit;
  path: string;
  state: FilterState;
  /** Ancla a la que lleva el clic en un mes, el último nivel: normalmente la tabla de detalle. */
  bottom?: string;
}) {
  const next = state.grain === "anio" ? "trimestre" : "mes";
  const linked = points.map((point) => ({
    ...point,
    href: filterHref(path, state, {
      range: bucketRange(point.periodo, state.grain),
      grain: next,
      hash: state.grain === "mes" ? bottom : id,
    }),
  }));
  return (
    <div id={id} className="scroll-mt-52">
      <ChartCard
        title={title}
        description={description}
        table={{
          columns: ["Periodo", ...series.map((s) => s.nombre)],
          rows: points.map((point) => [
            formatPeriodLong(point.periodo, state.grain),
            ...series.map((s) => formatValue(point.valores[s.id] ?? null, unit)),
          ]),
          links: linked.map((point) => point.href),
        }}
      >
        <nav aria-label="Detalle temporal" className="mb-4 inline-flex rounded-lg border p-0.5">
          {GRAINS.map((grain) => (
            <Link
              key={grain.id}
              href={filterHref(path, state, { grain: grain.id, hash: id })}
              scroll={false}
              aria-current={state.grain === grain.id ? "true" : undefined}
              className={cn(
                "inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                state.grain === grain.id && "bg-secondary text-foreground",
              )}
            >
              {grain.label}
            </Link>
          ))}
        </nav>
        <TrendChart
          points={linked}
          series={series}
          unit={unit}
          grain={state.grain}
          label={`${title}, por ${state.grain === "anio" ? "año" : state.grain}`}
        />
      </ChartCard>
    </div>
  );
}

const AGING_COLORS = ["var(--aging-0)", "var(--aging-1)", "var(--aging-2)", "var(--aging-3)", "var(--aging-4)"];

/** Antigüedad de saldos en una barra apilada: de lo no vencido a lo más antiguo. */
export function AgingCard({
  title,
  description,
  rows,
  empty,
}: {
  title: string;
  description: string;
  /** Tramos tal como los devuelve el motor; el id empieza por su orden (0_no_vencido…). */
  rows: BreakdownRow[];
  empty: string;
}) {
  const ordered = [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const total = ordered.reduce((sum, row) => sum + Math.max(0, Number(row.valor)), 0);
  return (
    <ChartCard
      title={title}
      description={description}
      table={{ columns: ["Tramo", "Importe"], rows: ordered.map((row) => [row.nombre, formatEurosExact(row.valor)]) }}
    >
      {total > 0 ? (
        <div>
          <div
            role="img"
            aria-label={`${title}: ${ordered.map((row) => `${row.nombre} ${formatEurosExact(row.valor)}`).join(", ")}`}
            className="flex h-9 w-full gap-0.5 overflow-hidden rounded-md"
          >
            {ordered.map((row) => {
              const share = (Math.max(0, Number(row.valor)) / total) * 100;
              if (share <= 0) return null;
              return (
                <div
                  key={row.id}
                  title={`${row.nombre}: ${formatEurosExact(row.valor)} (${formatPercent(share)})`}
                  className="h-full min-w-1 first:rounded-l-md last:rounded-r-md"
                  style={{ width: `${share}%`, background: AGING_COLORS[Number(row.id.charAt(0))] ?? AGING_COLORS[4] }}
                />
              );
            })}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            {ordered.map((row) => (
              <div key={row.id} className="min-w-0">
                <dt className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-[3px]"
                    style={{ background: AGING_COLORS[Number(row.id.charAt(0))] ?? AGING_COLORS[4] }}
                  />
                  <span className="truncate">{row.nombre}</span>
                </dt>
                <dd className="tabular mt-0.5 text-sm font-semibold">
                  {formatEurosExact(row.valor)}
                  <span className="ml-1.5 font-normal text-muted-foreground">
                    {formatPercent((Math.max(0, Number(row.valor)) / total) * 100)}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ) : (
        <p className="py-6 text-sm text-muted-foreground">{empty}</p>
      )}
    </ChartCard>
  );
}
