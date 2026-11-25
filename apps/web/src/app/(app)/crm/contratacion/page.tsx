import type { Metadata } from "next";
import { Suspense } from "react";

import { SellerChart } from "@/components/crm/charts";
import { count, isPreset, money, NOT_EVALUABLE, percent, PeriodLinks, Tile } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit";
import { getCrmContracting } from "@/lib/crm";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { presetRange, todayInMadrid, type PresetId } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Contratación" };

const PATH = "/crm/contratacion";

async function Contracting({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const raw = await searchParams;
  const preset: PresetId = isPreset(raw.periodo) ? raw.periodo : "anio";
  await noteReportView(user, "crm-contratacion", raw);
  const period = presetRange(preset, todayInMadrid());
  const loaded = await attempt(getCrmContracting(user.tenantId, period));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={PATH} />;
  const data = loaded.data;
  return (
    <div className="grid gap-8">
      <PeriodLinks path={PATH} current={preset} />
      <section aria-labelledby="total" className="grid gap-3">
        <SectionTitle id="total" title="Contratado en el periodo" lead={`Del ${formatDate(period.desde)} al ${formatDate(period.hasta)}. Pedidos confirmados por fecha de confirmación, sin IVA. No incluye lo facturado ni lo cobrado.`} />
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Contratado" value={money(data.total.contratado)} />
          <Tile label="Pedidos" value={count(data.total.pedidos)} />
          <Tile label="Ticket medio por pedido" value={money(data.total.ticket_medio)} />
          <Tile label="Sin oportunidad en el CRM" value={money(data.total.sin_oportunidad)} note="Pedidos hechos directamente en Ventas" />
        </dl>
      </section>
      {data.comerciales.length ? (
        <section aria-labelledby="comerciales" className="grid gap-3">
          <SectionTitle id="comerciales" title="Por comercial" />
          <div className="rounded-xl border bg-card p-5 shadow-xs">
            <SellerChart rows={data.comerciales.map((row) => ({ comercial: row.comercial, contratado: row.contratado, sin_oportunidad: row.sin_oportunidad }))} />
          </div>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[820px] text-sm">
              <caption className="sr-only">Contratación por comercial</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">Comercial</th>
                  {["Contratado", "Pedidos", "Ticket medio", "Margen", "Margen %", "Sin oportunidad"].map((column) => (
                    <th key={column} scope="col" className="px-4 py-2.5 text-right font-medium">{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.comerciales.map((row) => (
                  <tr key={row.comercial_id ?? "sin"} className="border-b last:border-0">
                    <th scope="row" className="px-4 py-2 text-left font-medium">{row.comercial}</th>
                    <td className="tabular px-4 py-2 text-right">{money(row.contratado)}</td>
                    <td className="tabular px-4 py-2 text-right">{count(row.pedidos)}</td>
                    <td className="tabular px-4 py-2 text-right">{money(row.ticket_medio)}</td>
                    <td className={`tabular px-4 py-2 text-right ${row.margen === null ? "text-muted-foreground" : ""}`} title={row.lineas_sin_coste ? `${row.lineas_sin_coste} líneas sin coste en Odoo` : undefined}>
                      {row.margen === null ? NOT_EVALUABLE : money(row.margen)}
                    </td>
                    <td className="tabular px-4 py-2 text-right">{percent(row.margen_pct)}</td>
                    <td className="tabular px-4 py-2 text-right">{money(row.sin_oportunidad)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">El margen sale «No evaluable» cuando alguna línea del pedido no tiene coste en Odoo: sumarlo daría una cifra engañosa.</p>
        </section>
      ) : null}
      <p className="text-sm text-muted-foreground">{data.preventa_motivo}</p>
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/crm/contratacion">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Contratación" lead="Lo que se ha vendido de verdad: pedidos confirmados, por comercial, con su ticket y su margen." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Contracting searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
