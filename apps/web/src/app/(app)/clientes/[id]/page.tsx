import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { FilterBar } from "@/components/dashboard/filter-bar";
import { InvoicesTable } from "@/components/dashboard/invoices-table";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getClientSummary } from "@/lib/clients";
import { getCompanies, getInvoices, getKpis, getPendingSummary, getSeries, trendRange } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { parseFilters } from "@/lib/filters";
import { formatDate, formatEurosExact, formatValue } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Cliente" };

const KPIS = ["facturacion", "num_facturas", "ticket_medio", "pendiente_cobro"];

async function Client({ params, search }: { params: Promise<{ id: string }>; search: PageProps<"/clientes/[id]">["searchParams"] }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  // Primero la sesión (dato dinámico) y después la fecha de hoy: Next no admite `new Date()` antes.
  const user = await getCurrentUser();
  const summaryLoaded = await attempt(getClientSummary(user.tenantId, id));
  if (!summaryLoaded.ok) return <DashboardError message={summaryLoaded.error} retryHref="/clientes/buscar" />;
  if (summaryLoaded.data === null) notFound();
  const client = summaryLoaded.data;

  const path = `/clientes/${id}`;
  const today = todayInMadrid();
  const state = parseFilters(await search, today);
  // En las métricas el cliente es el filtro «cliente»; en las facturas, el contacto.
  const metricFilter = { cliente: [id] };
  const invoiceFilters: Record<string, number[]> = { contacto: [id], ...(state.company ? { empresa: [state.company] } : {}) };
  const pendingRequest = { tipo: "venta", periodo: { desde: today, hasta: today }, pendientes: true, filtros: invoiceFilters } as const;
  const periodRequest = { tipo: "venta", periodo: state.range, filtros: invoiceFilters } as const;

  const loaded = await attempt(
    Promise.all([
      getCompanies(user.tenantId),
      getKpis(user.tenantId, KPIS, state, [], metricFilter),
      getSeries(user.tenantId, ["facturacion"], state, { range: trendRange(state, today), extra: metricFilter }),
      getPendingSummary(user.tenantId, { tipo: "venta", filtros: invoiceFilters, contactos: 1 }),
      getInvoices(user.tenantId, { ...pendingRequest, orden: "vencimiento", sentido: "asc", limite: 50 }),
      getInvoices(user.tenantId, { ...periodRequest, limite: 50 }),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={path} />;
  const [companies, kpis, series, pending, pendingInvoices, periodInvoices] = loaded.data;
  const total = pending.total;
  return (
    <div className="grid gap-8">
      <PageHeader title={client.nombre} lead={`${client.nif ? `NIF ${client.nif}. ` : ""}${client.facturas} ${client.facturas === 1 ? "factura" : "facturas"} en total, la última el ${client.ultima_factura ? formatDate(client.ultima_factura) : "—"}.`} />
      <FilterBar path={path} state={state} companies={companies} />

      <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.kpis.map((kpi) => (
          <KpiCard key={kpi.id} kpi={kpi} />
        ))}
      </section>

      <section aria-labelledby="evolucion" className="grid gap-3">
        <SectionTitle id="evolucion" title="Evolución de la facturación" lead="Base imponible de las facturas de venta, con las rectificativas restadas, por periodos. Cambia el detalle en el filtro." />
        {series.puntos.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No hay facturas de este cliente en el periodo.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
              <caption className="sr-only">Facturación del cliente por periodos</caption>
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th scope="col" className="px-3 py-2 text-left font-medium">
                    Periodo
                  </th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">
                    Facturación
                  </th>
                </tr>
              </thead>
              <tbody>
                {series.puntos.map((point) => (
                  <tr key={point.periodo} className="border-b last:border-0">
                    <th scope="row" className="px-3 py-1.5 text-left font-normal">
                      {point.periodo}
                    </th>
                    <td className="px-3 py-1.5 text-right">{formatValue(point.valores.facturacion ?? null, "moneda")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="pendiente" className="grid gap-3">
        <SectionTitle id="pendiente" title="Lo que debe hoy" lead="Foto de la última sincronización con Odoo: una factura cobrada hoy seguirá aquí hasta que se vuelva a sincronizar." />
        {total.facturas === 0 ? (
          <p className="text-[13px] text-muted-foreground">Este cliente no tiene facturas pendientes de cobro.</p>
        ) : (
          <>
            <dl className="grid gap-3 text-sm sm:grid-cols-4">
              {[
                ["Pendiente de cobro", formatEurosExact(total.pendiente)],
                ["De ello, vencido", formatEurosExact(total.vencido)],
                ["Facturas vencidas", `${total.facturas_vencidas} de ${total.facturas}`],
                ["La más antigua lleva", total.max_dias_vencida > 0 ? `${total.max_dias_vencida} días vencida` : "sin vencer"],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl border bg-card p-4">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
                <caption className="sr-only">Antigüedad de lo pendiente de cobro del cliente</caption>
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="px-3 py-2 text-left font-medium">
                      Antigüedad del vencimiento
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Facturas
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Pendiente
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pending.tramos.map((bucket) => (
                    <tr key={bucket.id} className="border-b last:border-0">
                      <th scope="row" className="px-3 py-1.5 text-left font-normal">
                        {bucket.nombre}
                      </th>
                      <td className="px-3 py-1.5 text-right">{bucket.facturas}</td>
                      <td className="px-3 py-1.5 text-right">{formatEurosExact(bucket.pendiente)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <InvoicesTable key={JSON.stringify(["p", invoiceFilters])} initial={pendingInvoices} request={pendingRequest} name={`cliente-${id}-pendiente-${today}`} />
          </>
        )}
      </section>

      <section aria-labelledby="facturas" className="grid gap-3">
        <SectionTitle id="facturas" title="Facturas del periodo" lead="Las facturas de venta emitidas a este cliente en el periodo. El número de cada factura abre la factura en Odoo; la tabla se puede ordenar, buscar y exportar a Excel." />
        <InvoicesTable key={JSON.stringify(["e", state.range, invoiceFilters])} initial={periodInvoices} request={periodRequest} name={`cliente-${id}-${state.range.desde}-${state.range.hasta}`} />
      </section>

      <Alert>
        <AlertTitle>Qué falta en esta ficha</AlertTitle>
        <AlertDescription>
          Los productos que compra, los abonos, su peso y posición entre los clientes, y el margen con su cobertura de coste llegan en la siguiente entrega. El plazo real de cobro no se puede calcular todavía: la sincronización con Odoo no copia los pagos; mientras tanto se muestran los días que lleva vencido lo pendiente.
        </AlertDescription>
      </Alert>
      <p className="text-[13px] text-muted-foreground">Las cifras salen del motor sobre la copia de Odoo en PostgreSQL, no de Odoo en vivo.</p>
    </div>
  );
}

export default function Page({ params, searchParams }: PageProps<"/clientes/[id]">) {
  return (
    <div className="grid gap-6">
      <Link href="/clientes/buscar" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        ← Buscar otro cliente
      </Link>
      <Suspense fallback={<DashboardSkeleton />}>
        <Client params={params} search={searchParams} />
      </Suspense>
    </div>
  );
}
