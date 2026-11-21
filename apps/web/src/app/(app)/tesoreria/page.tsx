import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AgingCard, BarsCard, TrendCard } from "@/components/dashboard/blocks";
import { EntriesTable } from "@/components/dashboard/entries-table";
import { DataFooter, FilterBar, type CrossLabel } from "@/components/dashboard/filter-bar";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { DashboardEmpty, DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Button } from "@/components/ui/button";
import { getBreakdown, getCompanies, getEntries, getKpis, getSeries, trendRange } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { engineFilters, filterHref, parseFilters } from "@/lib/filters";
import { formatDateTime } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Tesorería" };
const PATH = "/tesoreria";

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const today = todayInMadrid();
  const state = parseFilters(await searchParams, today);
  const account = state.cross.cuenta ?? null;
  const entryFilters = {
    ...engineFilters(state),
    linea: ["tesoreria"],
    ...(account ? { cuenta: [Number(account)] } : {}),
  };

  const loaded = await attempt(
    Promise.all([
      getCompanies(user.tenantId),
      getKpis(user.tenantId, ["tesoreria", "variacion_tesoreria", "flujo_caja_operativo", "fondo_maniobra", "cobros_previstos", "pagos_previstos"], state),
      getSeries(user.tenantId, ["tesoreria"], state, { range: trendRange(state, today), cross: ["cuenta"] }),
      getBreakdown(user.tenantId, "tesoreria", "cuenta", state, { limit: 12 }),
      getBreakdown(user.tenantId, "pendiente_cobro", "antiguedad", state),
      getBreakdown(user.tenantId, "pendiente_pago", "antiguedad", state),
      getEntries(user.tenantId, { periodo: state.range, filtros: entryFilters, limite: 50 }),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={filterHref(PATH, state)} />;
  const [companies, { kpis, meta }, trend, banks, receivable, payable, entries] = loaded.data;

  const hasData = banks.length > 0 || entries.total.filas > 0;
  const bank = account ? banks.find((row) => row.id === account) : null;
  const crossLabels: CrossLabel[] = account
    ? [{ key: "cuenta", label: "Cuenta", value: bank?.nombre ?? `n.º ${account}` }]
    : [];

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

          <TrendCard
            title={bank ? `Saldo de ${bank.nombre}` : "Saldo de caja y bancos"}
            description="Saldo a fin de cada periodo. Un clic baja de año a trimestre, de trimestre a mes y de mes a sus movimientos."
            points={trend.puntos}
            series={[{ id: "tesoreria", nombre: bank?.nombre ?? "Caja y bancos" }]}
            unit="moneda"
            path={PATH}
            state={state}
            bottom="detalle"
          />

          <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0">
            <BarsCard
              title="Dónde está el dinero"
              description="Saldo de cada cuenta de caja o banco al final del periodo. Un clic filtra por esa cuenta."
              rows={banks}
              column="Cuenta"
              empty="No hay cuentas de tesorería con saldo."
              path={PATH}
              state={state}
              cross="cuenta"
              totalLabel="Sobre la tesorería"
            />
            <div className="grid gap-3 [&>*]:min-w-0">
              <AgingCard
                title="Por cobrar, según vencimiento"
                description="Lo que deben los clientes hoy."
                rows={receivable}
                empty="No hay facturas pendientes de cobro."
              />
              <AgingCard
                title="Por pagar, según vencimiento"
                description="Lo que se debe a proveedores hoy."
                rows={payable}
                empty="No hay facturas pendientes de pago."
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-5 py-4">
            <p className="text-sm">
              <strong className="font-semibold">¿Y dentro de unos meses?</strong>{" "}
              <span className="text-muted-foreground">
                El informe de flujo de caja proyecta el saldo a doce meses y dice qué decidir.
              </span>
            </p>
            <Button asChild variant="outline" size="sm">
              <Link href={filterHref("/informes/flujo-de-caja-libre", { ...state, cross: {} })}>Ver la proyección</Link>
            </Button>
          </div>

          <section aria-label="Movimientos de tesorería" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
            <SectionTitle
              id="detalle"
              title="Movimientos de caja y bancos"
              lead={
                bank
                  ? `Apuntes de ${bank.nombre} en el periodo. Cada fila enlaza con su asiento en Odoo.`
                  : "Cobros y pagos del periodo en todas las cuentas de tesorería. Cada fila enlaza con su asiento en Odoo."
              }
            />
            <EntriesTable
              key={JSON.stringify([state.range, entryFilters])}
              initial={entries}
              request={{ periodo: state.range, filtros: entryFilters }}
              name={`tesoreria-${state.range.desde}-${state.range.hasta}`}
            />
          </section>
        </>
      )}
      <DataFooter sync={meta.ultimaSincronizacion ? formatDateTime(meta.ultimaSincronizacion) : null} reliable={meta.fiable} />
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/tesoreria">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Tesorería" lead="Cuánto dinero hay, en qué cuentas y qué está pendiente de entrar y de salir." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
