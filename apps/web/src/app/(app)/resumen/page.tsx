import { ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { BridgeChart, HBarChart, type HBarRow } from "@/components/cashflow/charts";
import { SEVERITY } from "@/components/cashflow/decisions";
import { DataFooter, FilterBar } from "@/components/dashboard/filter-bar";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { DashboardEmpty, DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { getCashflowReport } from "@/lib/cashflow";
import { getBreakdown, getCompanies, getKpis, getSeries, getTotals, trailingYear } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { filterHref, parseFilters } from "@/lib/filters";
import { formatDateTime, formatEurosExact, formatPeriodLong, formatValue } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { PNL_METRICS, pnlSteps } from "@/lib/pnl";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Resumen ejecutivo" };
const PATH = "/resumen";
const CASH = "/informes/flujo-de-caja-libre";

/** A dónde lleva cada tarjeta: la página donde esa cifra se explica. */
const DETAIL: Record<string, string> = {
  ingresos: "/resultados",
  ebitda: "/resultados",
  resultado_neto: "/resultados",
  margen_bruto_pct: "/resultados",
  tesoreria: "/tesoreria",
  flujo_caja_libre: CASH,
  pendiente_cobro: "/clientes",
};

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const today = todayInMadrid();
  const state = parseFilters(await searchParams, today);
  // En el resumen la evolución es siempre mensual y no hay filtros cruzados.
  const view = { ...state, grain: "mes" as const, cross: {} };
  const companies = view.company ? [view.company] : [];

    const loaded = await attempt(
      Promise.all([
      getCompanies(user.tenantId),
      getKpis(user.tenantId, Object.keys(DETAIL), view),
      getTotals(user.tenantId, PNL_METRICS, view),
      getSeries(user.tenantId, ["ingresos", "ebitda", "resultado_neto"], view, {
        range: trailingYear(view.range.hasta, today),
      }),
      getBreakdown(user.tenantId, "facturacion", "cliente", view, { limit: 8 }),
      // Las recomendaciones de caja son un extra: si fallan, el resumen se muestra igual.
      getCashflowReport(user.tenantId, { periodo: view.range, empresas: companies }).catch(() => null),
      ]),
    );
    if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={filterHref(PATH, view)} />;
    const [companyList, { kpis, meta }, totals, trend, customers, cash] = loaded.data;

    const steps = pnlSteps(totals);
    const hasData = steps.some((step) => Number(step.valor) !== 0) || kpis.some((k) => Number(k.valor ?? 0) !== 0);
    const decisions = cash?.informe?.decisiones.slice(0, 3) ?? [];
    const [hero, ...rest] = kpis;
    const link = (id: string) => {
      const target = DETAIL[id] ?? "/resultados";
      return filterHref(target, target === CASH ? { ...view, comparison: "periodo_anterior" } : view);
    };
    const customerRows: HBarRow[] = customers.map((row) => ({
      nombre: row.nombre,
      valor: row.valor,
      tone: 1 as const,
      href: filterHref("/clientes", view, { cross: { cliente: row.id } }),
    }));
    const series = ["ingresos", "ebitda", "resultado_neto"].map((id) => ({ id, nombre: trend.metricas[id]?.nombre ?? id }));

    return (
      <div className="grid gap-6 [&>*]:min-w-0">
        <FilterBar path={PATH} state={view} companies={companyList} />
        {!hasData ? (
          <DashboardEmpty />
        ) : (
          <>
            {decisions.length ? (
              <Link
                href={`${link("flujo_caja_libre")}#decisiones`}
                className="group block rounded-xl border bg-card px-5 py-4 transition-colors outline-none hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="flex items-center justify-between gap-4 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Lo más importante
                  <span className="inline-flex items-center gap-1 font-medium tracking-normal normal-case group-hover:text-foreground">
                    Ver qué decidir <ArrowRight aria-hidden className="size-3.5" />
                  </span>
                </span>
                <ul className="mt-2.5 grid gap-x-8 gap-y-2 md:grid-cols-3">
                  {decisions.map((decision) => {
                    const { Icon, tone, label } = SEVERITY[decision.severidad];
                    return (
                      <li key={decision.id} className="flex items-start gap-2 text-sm font-medium">
                        <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
                        <span>
                          <span className="sr-only">{label}: </span>
                          {decision.titulo}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </Link>
            ) : null}

            <section aria-label="Indicadores" className="grid gap-3 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
              {hero ? <KpiCard kpi={hero} href={link(hero.id)} hero /> : null}
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {rest.slice(0, 6).map((kpi) => (
                  <KpiCard key={kpi.id} kpi={kpi} href={link(kpi.id)} />
                ))}
              </div>
            </section>

            <ChartCard
              title="Ingresos, EBITDA y resultado de los últimos doce meses"
              description="Si las líneas se separan, crecen los ingresos pero no el beneficio."
              table={{
                columns: ["Mes", ...series.map((s) => s.nombre)],
                rows: trend.puntos.map((point) => [
                  formatPeriodLong(point.periodo, "mes"),
                  ...series.map((s) => formatValue(point.valores[s.id] ?? null, "moneda")),
                ]),
              }}
            >
              <TrendChart
                points={trend.puntos}
                series={series}
                unit="moneda"
                grain="mes"
                label="Evolución mensual de ingresos, EBITDA y resultado neto"
              />
            </ChartCard>

            <div className="grid gap-3 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] [&>*]:min-w-0">
              <ChartCard
                title="De los ingresos al resultado"
                description="Qué queda de cada euro ingresado. Un clic abre esa partida en Resultados."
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
                        filterHref("/resultados", view, { cross: { linea: step.linea as string }, hash: "partidas" }),
                      ]),
                  )}
                />
              </ChartCard>
              <ChartCard
                title="Clientes que más facturan"
                description="Facturación sin impuestos en el periodo. Un clic abre ese cliente."
                table={{ columns: ["Cliente", "Facturación"], rows: customerRows.map((row) => [row.nombre, formatEurosExact(row.valor)]) }}
              >
                {customerRows.length ? (
                  <HBarChart rows={customerRows} label="Clientes con más facturación en el periodo" totalLabel="Sobre estos clientes" />
                ) : (
                  <p className="py-6 text-sm text-muted-foreground">No hay facturas de venta en el periodo.</p>
                )}
              </ChartCard>
            </div>
          </>
        )}
        <DataFooter sync={meta.ultimaSincronizacion ? formatDateTime(meta.ultimaSincronizacion) : null} reliable={meta.fiable} />
      </div>
    );
}

export default function Page({ searchParams }: PageProps<"/resumen">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Resumen ejecutivo"
        lead="La situación del negocio de un vistazo. Cada tarjeta y cada gráfica llevan al detalle con un clic."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
