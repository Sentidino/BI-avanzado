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

export const metadata: Metadata = { title: "Compras y stock" };
const PATH = "/compras";

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const today = todayInMadrid();
  const state = parseFilters(await searchParams, today);
  const supplier = state.cross.proveedor ?? null;
  const category = state.cross.categoria ?? null;
  const asContact: Record<string, number[]> = supplier ? { contacto: [Number(supplier)] } : {};
  const invoiceFilters = { ...(state.company ? { empresa: [state.company] } : {}), ...asContact };
  const noSupplier = { ...state, cross: { ...state.cross, proveedor: undefined } };

  const loaded = await attempt(
    Promise.all([
      getCompanies(user.tenantId),
      getKpis(user.tenantId, ["compras", "pagos_previstos", "pendiente_pago"], state, ["proveedor"]),
      getKpis(user.tenantId, ["periodo_medio_pago"], state, [], asContact),
      getKpis(user.tenantId, ["valor_inventario", "rotacion_inventario"], state),
      getSeries(user.tenantId, ["compras"], state, { range: trendRange(state, today), cross: ["proveedor"] }),
      getBreakdown(user.tenantId, "compras", "proveedor", noSupplier, { limit: 10 }),
      getBreakdown(user.tenantId, "pendiente_pago", "antiguedad", state, { cross: ["proveedor"] }),
      getBreakdown(user.tenantId, "valor_inventario", "categoria", state, { limit: 10 }),
      category
        ? getBreakdown(user.tenantId, "valor_inventario", "producto", state, { cross: ["categoria"], limit: 12 })
        : Promise.resolve([]),
      getInvoices(user.tenantId, { tipo: "compra", periodo: state.range, filtros: invoiceFilters, limite: 50 }),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={filterHref(PATH, state)} />;
  const [companies, purchases, payment, stock, trend, suppliers, aging, stockByCategory, stockByProduct, invoices] = loaded.data;

  const hasData = suppliers.length > 0 || stockByCategory.length > 0 || invoices.total.filas > 0;
  const name = supplier ? suppliers.find((row) => row.id === supplier)?.nombre : null;
  const categoryName = category ? stockByCategory.find((row) => row.id === category)?.nombre : null;
  const crossLabels: CrossLabel[] = [
    ...(supplier ? [{ key: "proveedor" as const, label: "Proveedor", value: name ?? `n.º ${supplier}` }] : []),
    ...(category ? [{ key: "categoria" as const, label: "Categoría", value: categoryName ?? `n.º ${category}` }] : []),
  ];
  const scope = name ? ` a ${name}` : "";

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <FilterBar path={PATH} state={state} companies={companies} crossLabels={crossLabels} />
      {!hasData ? (
        <DashboardEmpty />
      ) : (
        <>
          <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[...purchases.kpis, ...payment.kpis, ...stock.kpis].map((kpi) => (
              <KpiCard
                key={kpi.id}
                kpi={kpi}
                href={filterHref(PATH, state, { hash: kpi.id.includes("inventario") ? "stock" : "evolucion" })}
              />
            ))}
          </section>

          <TrendCard
            title={`Compras${scope}`}
            description="Base imponible de las facturas de proveedor. Un clic baja de año a trimestre, de trimestre a mes y de mes a sus facturas."
            points={trend.puntos}
            series={[{ id: "compras", nombre: name ?? "Compras" }]}
            unit="moneda"
            path={PATH}
            state={state}
            bottom="facturas"
          />

          <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0">
            <BarsCard
              title="A quién se compra"
              description="Compras del periodo por proveedor. Un clic filtra la página por ese proveedor."
              rows={suppliers}
              column="Proveedor"
              empty="No hay facturas de proveedor en el periodo."
              path={PATH}
              state={state}
              cross="proveedor"
              totalLabel="Sobre las compras"
            />
            <AgingCard
              title={`Antigüedad de lo pendiente de pago${scope}`}
              description="Cuánto lleva vencido lo que se debe a proveedores. Lo más oscuro es lo más antiguo."
              rows={aging}
              empty="No hay facturas pendientes de pago."
            />
          </div>

          <div id="stock" className="grid scroll-mt-52 gap-3 lg:grid-cols-2 [&>*]:min-w-0">
            <BarsCard
              title="Valor del inventario por categoría"
              description="Existencias en almacén según Odoo, hoy. Un clic abre los productos de la categoría."
              rows={stockByCategory}
              column="Categoría"
              empty="No hay inventario valorado. Si no usáis el módulo de Inventario de Odoo, esta parte queda vacía."
              path={PATH}
              state={state}
              cross="categoria"
              hash="stock"
              totalLabel="Sobre el inventario"
            />
            <BarsCard
              title={categoryName ? `Productos de ${categoryName}` : "Productos de una categoría"}
              description={
                category ? "Los productos con más valor en almacén." : "Elige una categoría en la gráfica de al lado para ver sus productos."
              }
              rows={stockByProduct}
              column="Producto"
              empty={category ? "Esta categoría no tiene existencias." : "Ninguna categoría seleccionada."}
              path={PATH}
              state={state}
              totalLabel="Sobre la categoría"
            />
          </div>

          <section aria-label="Facturas de proveedor" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
            <SectionTitle
              id="facturas"
              title={`Facturas de proveedor del periodo${scope}`}
              lead="Las que componen las compras. Cada fila enlaza con la factura en Odoo."
            />
            <InvoicesTable
              key={JSON.stringify([state.range, invoiceFilters])}
              initial={invoices}
              request={{ tipo: "compra", periodo: state.range, filtros: invoiceFilters }}
              name={`compras-${state.range.desde}-${state.range.hasta}`}
            />
          </section>
        </>
      )}
      <DataFooter sync={purchases.meta.ultimaSincronizacion ? formatDateTime(purchases.meta.ultimaSincronizacion) : null} reliable={purchases.meta.fiable} />
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/compras">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Compras y stock" lead="A quién se compra, qué está pendiente de pago y cuánto vale lo que hay en almacén." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
