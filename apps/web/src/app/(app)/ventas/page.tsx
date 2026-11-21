import type { Metadata } from "next";
import { Suspense } from "react";

import { BarsCard, TrendCard } from "@/components/dashboard/blocks";
import { DataFooter, FilterBar, type CrossLabel } from "@/components/dashboard/filter-bar";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { DashboardEmpty, DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { getBreakdown, getCompanies, getKpis, getSeries, trendRange } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { filterHref, parseFilters } from "@/lib/filters";
import { formatDateTime } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Ventas" };
const PATH = "/ventas";

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const today = todayInMadrid();
  const state = parseFilters(await searchParams, today);
  const category = state.cross.categoria ?? null;
  const seller = state.cross.comercial ?? null;
  const product = category ? (state.cross.producto ?? null) : null;
  // Cada ranking se filtra por los demás filtros, no por el suyo, para poder cambiar de barra.
  const without = (...keys: ("categoria" | "comercial" | "producto")[]) => ({
    ...state,
    cross: Object.fromEntries(Object.entries(state.cross).filter(([key]) => !keys.includes(key as "categoria"))),
  });

  const loaded = await attempt(
    Promise.all([
      getCompanies(user.tenantId),
      getKpis(user.tenantId, ["importe_pedidos", "pedidos", "margen_pedidos", "margen_pedidos_pct"], state, ["categoria", "comercial", "producto"]),
      getKpis(user.tenantId, ["cartera_oportunidades", "tasa_conversion"], state, ["comercial"]),
      getSeries(user.tenantId, ["importe_pedidos", "margen_pedidos"], state, {
        range: trendRange(state, today),
        cross: ["categoria", "comercial", "producto"],
      }),
      getBreakdown(user.tenantId, "importe_pedidos", "categoria", without("categoria", "producto"), { cross: ["comercial"], limit: 10 }),
      category
        ? getBreakdown(user.tenantId, "importe_pedidos", "producto", without("producto"), { cross: ["categoria", "comercial"], limit: 12 })
        : Promise.resolve([]),
      getBreakdown(user.tenantId, "importe_pedidos", "comercial", without("comercial"), { cross: ["categoria", "producto"], limit: 10 }),
      getBreakdown(user.tenantId, "importe_pedidos", "cliente", state, { cross: ["categoria", "comercial", "producto"], limit: 10 }),
      getBreakdown(user.tenantId, "cartera_oportunidades", "etapa", state, { cross: ["comercial"], limit: 12 }),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={filterHref(PATH, state)} />;
  const [companies, orders, crm, trend, categories, products, sellers, customers, pipeline] = loaded.data;

  const hasData = categories.length > 0 || sellers.length > 0 || pipeline.length > 0;
  const categoryName = category ? categories.find((row) => row.id === category)?.nombre : null;
  const crossLabels: CrossLabel[] = [
    ...(category ? [{ key: "categoria" as const, label: "Categoría", value: categoryName ?? `n.º ${category}`, also: ["producto" as const] }] : []),
    ...(product ? [{ key: "producto" as const, label: "Producto", value: products.find((row) => row.id === product)?.nombre ?? `n.º ${product}` }] : []),
    ...(seller ? [{ key: "comercial" as const, label: "Comercial", value: sellers.find((row) => row.id === seller)?.nombre ?? `n.º ${seller}` }] : []),
  ];

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <FilterBar path={PATH} state={state} companies={companies} crossLabels={crossLabels} />
      {!hasData ? (
        <DashboardEmpty />
      ) : (
        <>
          <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[...orders.kpis, ...crm.kpis].map((kpi) => (
              <KpiCard key={kpi.id} kpi={kpi} href={filterHref(PATH, state, { hash: "evolucion" })} />
            ))}
          </section>

          <TrendCard
            title="Pedidos confirmados y su margen"
            description="Importe sin impuestos y margen de los pedidos de venta. Un clic baja de año a trimestre y de trimestre a mes."
            points={trend.puntos}
            series={[
              { id: "importe_pedidos", nombre: "Importe de pedidos" },
              { id: "margen_pedidos", nombre: "Margen" },
            ]}
            unit="moneda"
            path={PATH}
            state={state}
            bottom="categorias"
          />

          <div id="categorias" className="grid scroll-mt-52 gap-3 lg:grid-cols-2 [&>*]:min-w-0">
            <BarsCard
              title="Qué se vende"
              description="Importe de pedidos por categoría de producto. Un clic filtra la página y abre sus productos."
              rows={categories}
              column="Categoría"
              empty="No hay pedidos de venta confirmados en el periodo."
              path={PATH}
              state={state}
              cross="categoria"
              clears={["producto"]}
              totalLabel="Sobre las ventas"
            />
            <BarsCard
              title={categoryName ? `Productos de ${categoryName}` : "Productos de una categoría"}
              description={
                category
                  ? "Los productos que más venden dentro de la categoría. Un clic filtra por ese producto."
                  : "Elige una categoría en la gráfica de al lado para ver sus productos."
              }
              rows={products}
              column="Producto"
              empty={category ? "Esta categoría no tiene ventas en el periodo." : "Ninguna categoría seleccionada."}
              path={PATH}
              state={state}
              cross="producto"
              totalLabel="Sobre la categoría"
            />
          </div>

          <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0">
            <BarsCard
              title="Quién vende"
              description="Importe de pedidos por comercial. Un clic filtra la página por esa persona."
              rows={sellers}
              column="Comercial"
              empty="No hay pedidos con comercial asignado."
              path={PATH}
              state={state}
              cross="comercial"
              totalLabel="Sobre las ventas"
            />
            <BarsCard
              title="A quién se vende"
              description="Clientes con más importe de pedidos, con los filtros aplicados."
              rows={customers}
              column="Cliente"
              empty="No hay pedidos de venta en el periodo."
              path={PATH}
              state={state}
              totalLabel="Sobre estos clientes"
            />
          </div>

          <BarsCard
            title="Oportunidades abiertas por etapa"
            description="Ingreso esperado de lo que hay hoy en el CRM. Es una foto de la última sincronización."
            rows={pipeline}
            column="Etapa"
            empty="No hay oportunidades abiertas en el CRM."
            path={PATH}
            state={state}
            totalLabel="Sobre la cartera"
          />
        </>
      )}
      <DataFooter sync={orders.meta.ultimaSincronizacion ? formatDateTime(orders.meta.ultimaSincronizacion) : null} reliable={orders.meta.fiable} />
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/ventas">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Ventas" lead="Qué se vende, quién lo vende y a quién, y qué hay en la cartera comercial." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
