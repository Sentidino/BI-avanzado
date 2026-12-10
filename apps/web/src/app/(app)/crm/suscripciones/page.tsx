import { Building2, CalendarRange } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { count, many, money, Tile } from "@/components/crm/parts";
import { InstallationsChart, SubscriptionFlowChart } from "@/components/crm/subscription-charts";
import { DataTable } from "@/components/data-table/data-table";
import type { DataColumn, DataRow } from "@/components/data-table/types";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { noteReportView } from "@/lib/audit-view";
import { companyChoice, listCompanies } from "@/lib/company";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";
import { getSubscriptions, type SubscriptionsReport } from "@/lib/subscriptions";
import { parseSubscriptionPeriod, SUBSCRIPTION_PRESETS, type SubscriptionPreset } from "@/lib/subscriptions-period";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Suscripciones e instalaciones" };

const PATH = "/crm/suscripciones";
const field =
  "h-9 rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Selector de periodo: enlaces y un formulario GET. El estado vive en la URL y funciona sin JavaScript. */
function PeriodPicker({ preset, range, company }: { preset: SubscriptionPreset | "personalizado"; range: { desde: string; hasta: string }; company: string | null }) {
  return (
    <div className="grid min-w-0 gap-2 [&>*]:min-w-0">
      <div className="flex min-w-0 flex-wrap items-end gap-x-4 gap-y-3">
        <nav aria-label="Periodo" className="flex min-w-0 max-w-full overflow-x-auto rounded-lg border bg-card p-0.5 shadow-xs">
          {SUBSCRIPTION_PRESETS.map((item) => (
            <Link
              key={item.id}
              href={`${PATH}?periodo=${item.id}`}
              aria-current={preset === item.id ? "true" : undefined}
              scroll={false}
              className={cn(
                "inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                preset === item.id && "bg-secondary text-foreground shadow-xs",
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <form action={PATH} method="get" className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Desde
            <input type="date" name="desde" defaultValue={range.desde} required className={cn(field, "tabular")} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Hasta
            <input type="date" name="hasta" defaultValue={range.hasta} required className={cn(field, "tabular")} />
          </label>
          <Button type="submit" variant="outline" size="sm" className="h-9">
            Aplicar
          </Button>
        </form>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CalendarRange aria-hidden className="size-3.5" />
          Del {formatDate(range.desde)} al {formatDate(range.hasta)}
        </span>
        {company ? (
          <span className="inline-flex items-center gap-1.5">
            <Building2 aria-hidden className="size-3.5" />
            {company}
          </span>
        ) : null}
      </p>
    </div>
  );
}

const client = (id: number | null, name: string): DataRow[string] => ({ text: name, href: id === null ? null : `/clientes/${id}` });

function subscriptionColumns(report: SubscriptionsReport, churn: boolean): DataColumn[] {
  return [
    { id: "cliente", label: "Cliente", kind: "page", hideable: false },
    { id: "pedido", label: "Pedido", kind: "link" },
    { id: "plan", label: "Plan", kind: "text" },
    { id: "fecha", label: churn ? "Fecha de fin" : "Fecha de inicio", kind: "date" },
    { id: "mensual", label: "Importe mensual", kind: "money", empty: "Sin dato en Odoo" },
    ...(report.verComercial ? [{ id: "comercial", label: "Comercial", kind: "text" as const }] : []),
    ...(churn ? [{ id: "motivo", label: "Motivo", kind: "text" as const, empty: "Sin motivo" }] : []),
  ];
}

function subscriptionRows(rows: SubscriptionsReport["altas"]["filas"]): DataRow[] {
  return rows.map((row) => ({
    id: String(row.pedido_id),
    cliente: client(row.cliente_id, row.cliente),
    pedido: { text: row.pedido ?? `Pedido ${row.pedido_id}`, href: row.pedido_url },
    plan: row.plan,
    fecha: row.fecha,
    mensual: row.mensual,
    comercial: row.comercial,
    motivo: row.motivo,
  }));
}

function Subscriptions({ report }: { report: SubscriptionsReport }) {
  const { altas, bajas, neto } = report;
  const missing = (n: number) => (n ? `${many(n, "contrato", "contratos")} sin importe mensual en Odoo` : undefined);
  return (
    <section aria-labelledby="suscripciones" className="grid gap-4">
      <SectionTitle
        id="suscripciones"
        title="Altas y bajas de suscripciones"
        lead="Alta: contrato nuevo que empieza en el periodo (las renovaciones no cuentan). Baja: contrato cerrado en Odoo con fecha de fin en el periodo. Importe mensual recurrente sin IVA."
      />
      {report.suscripciones_disponibles ? null : (
        <Alert>
          <AlertTitle>Sin datos de suscripciones</AlertTitle>
          <AlertDescription>Este Odoo todavía no ha enviado datos de suscripciones (módulo no instalado o pendiente de sincronizar). No hay altas ni bajas que contar.</AlertDescription>
        </Alert>
      )}
      {report.suscripciones_disponibles && !report.renovaciones_separadas ? (
        <Alert>
          <AlertTitle>Las renovaciones pueden contarse como altas</AlertTitle>
          <AlertDescription>Odoo no envía de qué contrato sale cada renovación, así que no se pueden separar de las suscripciones nuevas.</AlertDescription>
        </Alert>
      ) : null}
      {report.suscripciones_disponibles ? (
        <>
          <dl aria-label="Totales de suscripciones del periodo" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <Tile label="Altas" value={count(altas.totales.numero)} note={`${money(altas.totales.mensual)} al mes${missing(altas.totales.sin_importe) ? ` · ${missing(altas.totales.sin_importe)}` : ""}`} />
            <Tile label="Bajas" value={count(bajas.totales.numero)} note={`${money(bajas.totales.mensual)} al mes${missing(bajas.totales.sin_importe) ? ` · ${missing(bajas.totales.sin_importe)}` : ""}`} />
            <Tile label="Saldo neto" value={`${neto.numero > 0 ? "+" : ""}${count(neto.numero)}`} note={`${money(neto.mensual)} al mes`} tone={neto.numero < 0 ? "warn" : undefined} />
          </dl>
          <div className="rounded-xl border bg-card p-5 shadow-xs">
            <h3 className="mb-3 text-sm font-medium">{report.detalle === "semana" ? "Altas y bajas por semana" : "Altas y bajas por mes"}</h3>
            <SubscriptionFlowChart points={report.serie} grain={report.detalle} />
          </div>
          <div className="grid gap-2">
            <h3 className="text-base font-semibold">Altas</h3>
            <DataTable
              caption="Altas de suscripciones del periodo"
              rowKey="id"
              exportName="altas-de-suscripciones"
              defaultSort={{ id: "fecha", desc: false }}
              columns={subscriptionColumns(report, false)}
              rows={subscriptionRows(altas.filas)}
              footer={{ cliente: `Total: ${many(altas.totales.numero, "alta", "altas")}`, mensual: altas.totales.mensual }}
              empty="No hay altas en este periodo."
            />
          </div>
          <div className="grid gap-2">
            <h3 className="text-base font-semibold">Bajas</h3>
            <DataTable
              caption="Bajas de suscripciones del periodo"
              rowKey="id"
              exportName="bajas-de-suscripciones"
              defaultSort={{ id: "fecha", desc: false }}
              columns={subscriptionColumns(report, true)}
              rows={subscriptionRows(bajas.filas)}
              footer={{ cliente: `Total: ${many(bajas.totales.numero, "baja", "bajas")}`, mensual: bajas.totales.mensual }}
              empty="No hay bajas en este periodo."
            />
          </div>
        </>
      ) : null}
    </section>
  );
}

function Installations({ report }: { report: SubscriptionsReport }) {
  const data = report.instalaciones;
  return (
    <section aria-labelledby="instalaciones" className="grid gap-4">
      <SectionTitle
        id="instalaciones"
        title="Clientes con instalación"
        lead="Pedidos de venta confirmados en el periodo con algún producto cuyo nombre empieza por «Instalación», también los de 0 €. Importe sin IVA de esas líneas."
      />
      <dl aria-label="Totales de instalaciones del periodo" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Tile label="Clientes" value={count(data.totales.clientes)} />
        <Tile label="Pedidos" value={count(data.totales.pedidos)} />
        <Tile label="Importe sin IVA" value={money(data.totales.importe)} />
      </dl>
      {data.productos.length > 1 ? (
        <div className="rounded-xl border bg-card p-5 shadow-xs">
          <h3 className="mb-3 text-sm font-medium">Pedidos por producto de instalación</h3>
          <InstallationsChart rows={data.productos} />
        </div>
      ) : null}
      <DataTable
        caption="Clientes que han comprado una instalación en el periodo"
        rowKey="id"
        exportName="clientes-con-instalacion"
        defaultSort={{ id: "importe", desc: true }}
        search="Buscar cliente o producto"
        columns={[
          { id: "cliente", label: "Cliente", kind: "page", hideable: false },
          { id: "productos", label: "Productos de instalación", kind: "text" },
          { id: "pedidos", label: "Pedidos", kind: "int" },
          { id: "importe", label: "Importe sin IVA", kind: "money" },
          { id: "ultimo", label: "Último pedido", kind: "date" },
          { id: "odoo", label: "En Odoo", kind: "link" },
        ]}
        rows={data.clientes.map((row, index) => ({
          id: String(row.cliente_id ?? `sin-${index}`),
          cliente: client(row.cliente_id, row.cliente),
          productos: row.productos.join(", "),
          pedidos: row.pedidos,
          importe: row.importe,
          ultimo: row.ultimo_pedido,
          odoo: { text: row.ultimo_pedido_nombre ?? "Último pedido", href: row.ultimo_pedido_url },
        }))}
        footer={{ cliente: `Total: ${many(data.totales.clientes, "cliente", "clientes")}`, pedidos: data.totales.pedidos, importe: data.totales.importe }}
        empty="Ningún cliente ha comprado una instalación en este periodo."
      />
    </section>
  );
}

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const raw = await searchParams;
  await noteReportView(user, "crm-suscripciones", raw);
  const { preset, range } = parseSubscriptionPeriod(raw, todayInMadrid());
  const loaded = await attempt(Promise.all([getSubscriptions(user.tenantId, range), listCompanies(user.tenantId), companyChoice(user.tenantId)]));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={PATH} />;
  const [report, companies, choice] = loaded.data;
  const company = companies.length > 1 ? (companies.find((item) => item.id === choice.selected)?.nombre ?? "Todas las empresas (suma sin consolidar)") : null;
  return (
    <div className="grid min-w-0 gap-8 [&>*]:min-w-0">
      <PeriodPicker preset={preset} range={range} company={company} />
      <Subscriptions report={report} />
      <Installations report={report} />
      {report.notas.length ? (
        <ul className="grid gap-1 text-sm text-muted-foreground">
          {report.notas.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/crm/suscripciones">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Suscripciones e instalaciones" lead="Qué contratos de suscripción entran y salen, y qué clientes han comprado una instalación." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
