import type { Metadata } from "next";
import { Suspense } from "react";

import { AgingCard, BarsCard, TrendCard } from "@/components/dashboard/blocks";
import { DataFooter, FilterBar, type CrossLabel } from "@/components/dashboard/filter-bar";
import { InvoicesTable } from "@/components/dashboard/invoices-table";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { DashboardEmpty, DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { getBreakdown, getCompanies, getInvoices, getKpis, getSeries, trendRange } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { filterHref, parseFilters } from "@/lib/filters";
import { formatDateTime } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Clientes y cobros" };
const PATH = "/clientes";

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const today = todayInMadrid();
  const state = parseFilters(await searchParams, today);
  const customer = state.cross.cliente ?? null;
  // Las facturas filtran por cliente; las métricas contables, por el mismo contacto.
  const asContact: Record<string, number[]> = customer ? { contacto: [Number(customer)] } : {};
  const invoiceFilters = { ...(state.company ? { empresa: [state.company] } : {}), ...asContact };
  const unfiltered = { ...state, cross: {} };

  const loaded = await attempt(
    Promise.all([
      getCompanies(user.tenantId),
      getKpis(user.tenantId, ["facturacion", "ticket_medio", "clientes_activos", "cobros_previstos", "pendiente_cobro"], state, ["cliente"]),
      getKpis(user.tenantId, ["periodo_medio_cobro"], state, [], asContact),
      getSeries(user.tenantId, ["facturacion"], state, { range: trendRange(state, today), cross: ["cliente"] }),
      getBreakdown(user.tenantId, "facturacion", "cliente", unfiltered, { limit: 10 }),
      getBreakdown(user.tenantId, "pendiente_cobro", "cliente", unfiltered, { limit: 10 }),
      getBreakdown(user.tenantId, "pendiente_cobro", "antiguedad", state, { cross: ["cliente"] }),
      getInvoices(user.tenantId, { tipo: "venta", periodo: state.range, pendientes: true, filtros: invoiceFilters, orden: "vencimiento", sentido: "asc", limite: 50 }),
      getInvoices(user.tenantId, { tipo: "venta", periodo: state.range, filtros: invoiceFilters, limite: 50 }),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={filterHref(PATH, state)} />;
  const [companies, sales, collection, trend, topSales, topDebt, aging, pending, issued] = loaded.data;

  const kpis = [...sales.kpis, ...collection.kpis];
  const hasData = topSales.length > 0 || topDebt.length > 0 || issued.total.filas > 0;
  const name = customer ? [...topSales, ...topDebt].find((row) => row.id === customer)?.nombre : null;
  const crossLabels: CrossLabel[] = customer
    ? [{ key: "cliente", label: "Cliente", value: name ?? `n.º ${customer}` }]
    : [];
  const scope = name ? ` de ${name}` : "";

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <FilterBar path={PATH} state={state} companies={companies} crossLabels={crossLabels} />
      {!hasData ? (
        <DashboardEmpty />
      ) : (
        <>
          <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {kpis.map((kpi) => (
              <KpiCard
                key={kpi.id}
                kpi={kpi}
                href={filterHref(PATH, state, { hash: kpi.id === "pendiente_cobro" || kpi.id === "cobros_previstos" ? "pendientes" : "evolucion" })}
              />
            ))}
          </section>

          <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0">
            <BarsCard
              title="Quién compra más"
              description="Facturación sin impuestos en el periodo. Un clic filtra toda la página por ese cliente."
              rows={topSales}
              column="Cliente"
              empty="No hay facturas de venta en el periodo."
              path={PATH}
              state={state}
              cross="cliente"
              totalLabel="Sobre estos clientes"
            />
            <BarsCard
              title="Quién debe más"
              description="Saldo pendiente de cobro hoy. Un clic filtra toda la página por ese cliente."
              rows={topDebt}
              column="Cliente"
              empty="Ningún cliente tiene saldo pendiente."
              path={PATH}
              state={state}
              cross="cliente"
              totalLabel="Sobre estos clientes"
            />
          </div>

          <AgingCard
            title={`Antigüedad de lo pendiente de cobro${scope}`}
            description="Cuánto lleva vencido lo que deben los clientes. Lo más oscuro es lo más antiguo."
            rows={aging}
            empty="No hay facturas pendientes de cobro."
          />

          <TrendCard
            title={`Facturación${scope}`}
            description="Un clic baja de año a trimestre, de trimestre a mes y de mes a sus facturas."
            points={trend.puntos}
            series={[{ id: "facturacion", nombre: name ?? "Facturación" }]}
            unit="moneda"
            path={PATH}
            state={state}
            bottom="facturas"
          />

          <section aria-label="Facturas pendientes de cobro" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
            <SectionTitle
              id="pendientes"
              title={`Facturas pendientes de cobro${scope}`}
              lead="Todas las que tienen saldo hoy, sea cual sea su fecha, empezando por las que vencieron antes."
            />
            <InvoicesTable
              key={JSON.stringify(["p", invoiceFilters])}
              initial={pending}
              request={{ tipo: "venta", periodo: state.range, pendientes: true, filtros: invoiceFilters }}
              name={`pendiente-de-cobro-${today}`}
            />
          </section>

          <section aria-label="Facturas del periodo" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
            <SectionTitle id="facturas" title={`Facturas emitidas en el periodo${scope}`} lead="Las que componen la facturación. Cada fila enlaza con la factura en Odoo." />
            <InvoicesTable
              key={JSON.stringify(["e", state.range, invoiceFilters])}
              initial={issued}
              request={{ tipo: "venta", periodo: state.range, filtros: invoiceFilters }}
              name={`facturas-${state.range.desde}-${state.range.hasta}`}
            />
          </section>
        </>
      )}
      <DataFooter sync={sales.meta.ultimaSincronizacion ? formatDateTime(sales.meta.ultimaSincronizacion) : null} reliable={sales.meta.fiable} />
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/clientes">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Clientes y cobros" lead="A quién se vende, quién debe y cuánto lleva vencido. Pulsa un cliente para ver solo lo suyo." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
