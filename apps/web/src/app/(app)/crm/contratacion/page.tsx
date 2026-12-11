import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { Suspense } from "react";

import { SellerChart } from "@/components/crm/charts";
import { DataTable } from "@/components/data-table/data-table";
import { count, isPreset, money, PeriodLinks, Tile } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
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
          <DataTable
            caption="Contratación por comercial"
            rowKey="comercial"
            exportName="contratacion-por-comercial"
            defaultSort={{ id: "contratado", desc: true }}
            columns={[
              { id: "comercial", label: "Comercial", kind: "text", hideable: false },
              { id: "contratado", label: "Contratado", kind: "money" },
              { id: "pedidos", label: "Pedidos", kind: "int" },
              { id: "ticket_medio", label: "Ticket medio", kind: "money" },
              { id: "margen", label: "Margen", kind: "money" },
              { id: "margen_pct", label: "Margen %", kind: "percent" },
              { id: "sin_oportunidad", label: "Sin oportunidad", kind: "money" },
            ]}
            rows={data.comerciales.map((row) => ({
              comercial: row.comercial,
              contratado: row.contratado,
              pedidos: row.pedidos,
              ticket_medio: row.ticket_medio,
              margen: row.margen,
              margen_pct: row.margen_pct,
              sin_oportunidad: row.sin_oportunidad,
            }))}
            footer={{
              comercial: "Total",
              contratado: data.total.contratado,
              pedidos: data.total.pedidos,
              ticket_medio: data.total.ticket_medio,
              sin_oportunidad: data.total.sin_oportunidad,
            }}
          />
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
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Contracting searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
