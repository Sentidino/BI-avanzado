import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { BridgeChart, HBarChart, type HBarRow } from "@/components/cashflow/charts";
import { EntriesTable } from "@/components/dashboard/entries-table";
import { DataFooter, FilterBar, type CrossLabel } from "@/components/dashboard/filter-bar";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { DashboardEmpty, DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { TrendChart } from "@/components/dashboard/trend-chart";
import {
  bucketRange,
  getBreakdown,
  getCompanies,
  getEntries,
  getKpis,
  getSeries,
  getTotals,
  trailingYear,
} from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { engineFilters, filterHref, GRAINS, parseFilters, type FilterState } from "@/lib/filters";
import { formatDateTime, formatEurosExact, formatPeriodLong, formatValue } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { PNL_METRICS, pnlSteps } from "@/lib/pnl";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Resultados" };
const PATH = "/resultados";

/** Partidas de la cuenta de resultados: línea de informe y métrica que la mide. */
const LINES: Record<string, { metric: string; nombre: string; gasto: boolean }> = {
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

/** Rango de la gráfica de evolución según el detalle elegido. */
function trendRange(state: FilterState, today: string) {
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

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const today = todayInMadrid();
  const state = parseFilters(await searchParams, today);
  const line = state.cross.linea && LINES[state.cross.linea] ? state.cross.linea : null;
  const selected = line ? LINES[line] : null;
  const account = line ? (state.cross.cuenta ?? null) : null;

    const trendIds = selected ? [selected.metric] : ["ingresos", "ebitda", "resultado_neto"];
    const entryFilters = {
      ...engineFilters(state),
      linea: line ? [line] : Object.keys(LINES),
      ...(account ? { cuenta: [Number(account)] } : {}),
    };
    const loaded = await attempt(
      Promise.all([
      getCompanies(user.tenantId),
      getKpis(user.tenantId, ["ingresos", "margen_bruto", "margen_bruto_pct", "ebitda", "ebitda_pct", "resultado_neto"], state),
      getTotals(user.tenantId, PNL_METRICS, state),
      getSeries(user.tenantId, trendIds, state, {
        range: trendRange(state, today),
        cross: selected ? ["cuenta"] : [],
      }),
      selected ? getBreakdown(user.tenantId, selected.metric, "cuenta", state, { limit: 12 }) : Promise.resolve([]),
      getEntries(user.tenantId, { periodo: state.range, filtros: entryFilters, limite: 50 }),
      ]),
    );
    if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={filterHref(PATH, state)} />;
    const [companies, { kpis, meta }, totals, trend, accounts, entries] = loaded.data;

    const steps = pnlSteps(totals);
    const hasData = steps.some((step) => Number(step.valor) !== 0);
    const accountName = account ? accounts.find((row) => row.id === account)?.nombre : null;
    const crossLabels: CrossLabel[] = [
      ...(selected ? [{ key: "linea" as const, label: "Partida", value: selected.nombre, also: ["cuenta" as const] }] : []),
      ...(account ? [{ key: "cuenta" as const, label: "Cuenta", value: accountName ?? `n.º ${account}` }] : []),
    ];

    const expenses: HBarRow[] = Object.entries(LINES)
      .filter(([, info]) => info.gasto && Number(totals[info.metric] ?? "0") !== 0)
      .map(([id, info]) => ({
        nombre: info.nombre,
        valor: totals[info.metric] ?? "0",
        tone: 1 as const,
        selected: line === id,
        // Un segundo clic en la misma barra quita el filtro.
        href: filterHref(PATH, state, { cross: { linea: line === id ? null : id, cuenta: null } }),
      }))
      .sort((a, b) => Number(b.valor) - Number(a.valor));

    const accountRows: HBarRow[] = accounts.map((row) => ({
      nombre: row.nombre,
      valor: row.valor,
      tone: 1 as const,
      selected: account === row.id,
      href: filterHref(PATH, state, { cross: { cuenta: account === row.id ? null : row.id }, hash: "detalle" }),
    }));

    const nextGrain = state.grain === "anio" ? "trimestre" : "mes";
    const points = trend.puntos.map((point) => ({
      ...point,
      // Año -> trimestres de ese año -> meses de ese trimestre -> apuntes de ese mes.
      href: filterHref(PATH, state, {
        range: bucketRange(point.periodo, state.grain),
        grain: nextGrain,
        hash: state.grain === "mes" ? "detalle" : "evolucion",
      }),
    }));
    const series = trendIds.map((id) => ({ id, nombre: selected ? selected.nombre : (trend.metricas[id]?.nombre ?? id) }));
    const unit = trend.metricas[trendIds[0] ?? ""]?.unidad ?? "moneda";

    return (
      <div className="grid gap-6 [&>*]:min-w-0">
        <FilterBar path={PATH} state={state} companies={companies} crossLabels={crossLabels} />
        {!hasData ? (
          <DashboardEmpty />
        ) : (
          <>
            <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {kpis.map((kpi) => (
                <KpiCard key={kpi.id} kpi={kpi} href={filterHref(PATH, state, { hash: "evolucion" })} />
              ))}
            </section>

            <ChartCard
              title="De los ingresos al resultado"
              description="Cada barra es una partida de la cuenta de resultados. Un clic en una partida filtra el resto de la página."
              legend={
                <>
                  <LegendItem color="var(--chart-positive)" label="Suma" />
                  <LegendItem color="var(--chart-negative)" label="Resta" />
                  <LegendItem color="var(--chart-total)" label="Subtotal" />
                </>
              }
              table={{
                columns: ["Concepto", "Importe"],
                rows: steps.map((step) => [
                  step.tipo === "paso" ? `   ${step.nombre}` : step.nombre.toUpperCase(),
                  formatEurosExact(step.valor),
                ]),
              }}
            >
              <BridgeChart
                steps={steps}
                notes={{}}
                label="Cascada de ingresos a resultado"
                hrefs={Object.fromEntries(
                  steps
                    .filter((step) => step.linea)
                    .map((step) => [
                      step.id,
                      filterHref(PATH, state, { cross: { linea: step.linea as string, cuenta: null }, hash: "partidas" }),
                    ]),
                )}
              />
            </ChartCard>

            <div id="evolucion" className="scroll-mt-52">
              <ChartCard
                title={selected ? `Evolución de ${selected.nombre.toLowerCase()}` : "Evolución de ingresos, EBITDA y resultado"}
                description="Un clic en un punto profundiza en ese periodo: de año a trimestre, de trimestre a mes y de mes a sus apuntes."
                table={{
                  columns: ["Periodo", ...series.map((s) => s.nombre)],
                  rows: points.map((point) => [
                    formatPeriodLong(point.periodo, state.grain),
                    ...series.map((s) => formatValue(point.valores[s.id] ?? null, unit)),
                  ]),
                }}
              >
                <nav aria-label="Detalle temporal" className="mb-4 inline-flex rounded-lg border p-0.5">
                  {GRAINS.map((grain) => (
                    <Link
                      key={grain.id}
                      href={filterHref(PATH, state, { grain: grain.id, hash: "evolucion" })}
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
                  points={points}
                  series={series}
                  unit={unit}
                  grain={state.grain}
                  label={`Evolución por ${state.grain} de ${series.map((s) => s.nombre).join(", ")}`}
                />
              </ChartCard>
            </div>

            <div id="partidas" className="grid scroll-mt-52 gap-3 lg:grid-cols-2 [&>*]:min-w-0">
              <ChartCard
                title="En qué se va el dinero"
                description="Gastos del periodo por partida, de mayor a menor. Un clic filtra por esa partida."
                table={{ columns: ["Partida", "Importe"], rows: expenses.map((row) => [row.nombre, formatEurosExact(row.valor)]) }}
              >
                {expenses.length ? (
                  <HBarChart rows={expenses} label="Gastos del periodo por partida" totalLabel="Sobre el gasto total" />
                ) : (
                  <p className="text-sm text-muted-foreground">No hay gastos contabilizados en el periodo.</p>
                )}
              </ChartCard>
              <ChartCard
                title={selected ? `Cuentas de ${selected.nombre.toLowerCase()}` : "Cuentas de una partida"}
                description={
                  selected
                    ? "Las cuentas contables que más pesan. Un clic muestra sus apuntes."
                    : "Elige una partida en la gráfica de al lado o en la cascada para ver sus cuentas."
                }
                table={{ columns: ["Cuenta", "Importe"], rows: accountRows.map((row) => [row.nombre, formatEurosExact(row.valor)]) }}
              >
                {accountRows.length ? (
                  <HBarChart rows={accountRows} label={`Cuentas de ${selected?.nombre ?? ""}`} totalLabel="Sobre estas cuentas" />
                ) : (
                  <p className="py-6 text-sm text-muted-foreground">
                    {selected ? "Esta partida no tiene movimientos en el periodo." : "Ninguna partida seleccionada."}
                  </p>
                )}
              </ChartCard>
            </div>

            <section aria-label="Detalle de apuntes" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
              <SectionTitle
                id="detalle"
                title="Apuntes que componen estas cifras"
                lead={
                  crossLabels.length
                    ? `Filtrados por ${crossLabels.map((c) => `${c.label.toLowerCase()} ${c.value}`).join(" y ")}. Cada fila enlaza con su asiento en Odoo.`
                    : "Todos los apuntes de la cuenta de resultados del periodo. Cada fila enlaza con su asiento en Odoo."
                }
              />
              <EntriesTable
                key={JSON.stringify([state.range, entryFilters])}
                initial={entries}
                periodo={state.range}
                filtros={entryFilters}
                name={`apuntes-${state.range.desde}-${state.range.hasta}`}
              />
            </section>
          </>
        )}
        <DataFooter sync={meta.ultimaSincronizacion ? formatDateTime(meta.ultimaSincronizacion) : null} reliable={meta.fiable} />
      </div>
    );
}

export default function Page({ searchParams }: PageProps<"/resultados">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Resultados"
        lead="Cuánto se ha ganado, de dónde viene y en qué se va. Pulsa cualquier barra o punto para llegar hasta el apunte."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
