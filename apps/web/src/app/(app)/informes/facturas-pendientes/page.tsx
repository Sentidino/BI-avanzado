import { X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ChartCard } from "@/components/cashflow/chart-card";
import { HBarChart, type HBarRow } from "@/components/cashflow/charts";
import { InvoicesTable } from "@/components/dashboard/invoices-table";
import { PrintButton } from "@/components/dashboard/print-button";
import { DashboardError, DashboardSkeleton, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  AGING_BUCKETS,
  getCompanies,
  getInvoices,
  getPendingSummary,
  type AgingBucket,
  type PendingSummary,
} from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { formatEuros, formatInteger } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { noteReportView } from "@/lib/audit";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Facturas pendientes" };
const PATH = "/informes/facturas-pendientes";

type View = "cobrar" | "pagar";
type State = { view: View; company: number | null; bucket: AgingBucket | null; contact: number | null };

const TEXTS = {
  cobrar: {
    tab: "Por cobrar",
    total: "Pendiente de cobro",
    who: "Quién debe más",
    whoLead: "Clientes con más saldo pendiente. Un clic filtra el informe por ese cliente.",
    contact: "Cliente",
    contacts: ["cliente", "clientes"],
    soon: "Vence en 7 días",
    soonDetail: "Aún en plazo: un recordatorio ahora evita el retraso.",
    priority: "A quién reclamar primero",
    priorityLead: "Clientes con más importe vencido. Empieza por arriba: es la forma más barata de conseguir caja.",
    table: "Facturas pendientes de cobro",
    empty: "No hay ninguna factura pendiente de cobro.",
    none: "Ningún cliente tiene facturas vencidas.",
  },
  pagar: {
    tab: "Por pagar",
    total: "Pendiente de pago",
    who: "A quién se debe más",
    whoLead: "Proveedores con más saldo pendiente. Un clic filtra el informe por ese proveedor.",
    contact: "Proveedor",
    contacts: ["proveedor", "proveedores"],
    soon: "Vence en 7 días",
    soonDetail: "Lo que hay que tener en caja esta semana.",
    priority: "Qué pagar o negociar primero",
    priorityLead: "Proveedores con más importe vencido. Paga o pacta un calendario antes de que afecte al suministro.",
    table: "Facturas pendientes de pago",
    empty: "No hay ninguna factura pendiente de pago.",
    none: "No hay facturas de proveedor vencidas.",
  },
} as const;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const id = (value: string | undefined) => (value && /^\d{1,12}$/.test(value) ? Number(value) : null);

function href(state: State, change: Partial<State> = {}, hash?: string): string {
  const next = { ...state, ...change };
  const params = new URLSearchParams();
  if (next.view === "pagar") params.set("tipo", "pagar");
  if (next.company) params.set("empresa", String(next.company));
  if (next.bucket) params.set("tramo", next.bucket);
  if (next.contact) params.set("contacto", String(next.contact));
  const query = params.toString();
  return `${PATH}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

function Stat({ label, value, detail, tone }: { label: string; value: string; detail: string; tone?: "danger" }) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
      <p className={cn("tabular mt-2 text-2xl font-semibold tracking-tight", tone === "danger" && "text-destructive")}>{value}</p>
      <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">{detail}</p>
    </div>
  );
}

const plural = (count: number, [one, many]: readonly [string, string]) => `${formatInteger(count)} ${count === 1 ? one : many}`;

function Priorities({ summary, state, view }: { summary: PendingSummary; state: State; view: View }) {
  const texts = TEXTS[view];
  const overdue = summary.contactos
    .filter((contact) => Number(contact.vencido) > 0)
    .sort((a, b) => Number(b.vencido) - Number(a.vencido))
    .slice(0, 5);
  return (
    <section aria-labelledby="prioridades" className="rounded-xl border bg-card p-5 sm:p-6">
      <h2 id="prioridades" className="text-base font-semibold tracking-tight">{texts.priority}</h2>
      <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">{texts.priorityLead}</p>
      {overdue.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">{texts.none}</p>
      ) : (
        <ol className="mt-3 divide-y text-sm">
          {overdue.map((contact, index) => (
            <li key={contact.id ?? contact.nombre} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3">
              <span className="min-w-0">
                <span className="tabular mr-2 text-muted-foreground">{index + 1}.</span>
                <span className="font-medium">{contact.nombre}</span>
                <span className="block pl-6 text-[13px] text-muted-foreground">
                  {plural(contact.facturas, ["factura pendiente", "facturas pendientes"])} · la más antigua lleva{" "}
                  {formatInteger(contact.max_dias_vencida)} días vencida · total pendiente {formatEuros(contact.pendiente)}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-3 pl-6">
                <span className="tabular font-semibold text-destructive">{formatEuros(contact.vencido)} vencidos</span>
                {contact.id !== null ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={href(state, { contact: contact.id, bucket: null }, "facturas")}>Ver sus facturas</Link>
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const raw = await searchParams;
  await noteReportView(user, "facturas-pendientes", raw);
  const tramo = first(raw.tramo);
  const state: State = {
    view: first(raw.tipo) === "pagar" ? "pagar" : "cobrar",
    company: id(first(raw.empresa)),
    bucket: AGING_BUCKETS.find((bucket) => bucket === tramo) ?? null,
    contact: id(first(raw.contacto)),
  };
  const texts = TEXTS[state.view];
  const tipo = state.view === "cobrar" ? "venta" : "compra";
  const today = todayInMadrid();
  const filtros: Record<string, number[]> = {
    ...(state.company ? { empresa: [state.company] } : {}),
    ...(state.contact ? { contacto: [state.contact] } : {}),
  };
  const tramos = state.bucket ? [state.bucket] : [];
  // Las facturas pendientes son una foto de hoy: el periodo no las filtra.
  const request = { tipo, periodo: { desde: today, hasta: today }, pendientes: true, filtros, tramos } as const;

  const loaded = await attempt(
    Promise.all([
      getCompanies(user.tenantId),
      getPendingSummary(user.tenantId, { tipo, filtros, tramos, contactos: 12 }),
      getInvoices(user.tenantId, { ...request, tramos: [...tramos], orden: "vencimiento", sentido: "asc", limite: 50 }),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={href(state)} />;
  const [companies, summary, invoices] = loaded.data;
  const total = summary.total;
  const contactName = state.contact ? (summary.contactos.find((c) => c.id === state.contact)?.nombre ?? `n.º ${state.contact}`) : null;
  const bucketName = state.bucket ? (summary.tramos.find((b) => b.id === state.bucket)?.nombre ?? state.bucket) : null;

  const aging: HBarRow[] = summary.tramos.map((bucket, index) => ({
    nombre: bucket.nombre,
    valor: bucket.pendiente,
    tone: index === 0 ? "neutral" : ((index - 1) as 0 | 1 | 2 | 3),
    href: href(state, { bucket: state.bucket === bucket.id ? null : bucket.id }),
    selected: state.bucket === bucket.id,
  }));
  const contacts: HBarRow[] = summary.contactos
    .filter((contact) => contact.id !== null)
    .map((contact) => ({
      nombre: contact.nombre,
      valor: contact.pendiente,
      href: href(state, { contact: state.contact === contact.id ? null : contact.id }),
      selected: state.contact === contact.id,
    }));

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <nav aria-label="Tipo de factura" className="flex rounded-lg border p-0.5">
          {(["cobrar", "pagar"] as const).map((view) => (
            <Link
              key={view}
              href={href({ ...state, view, contact: null, bucket: null })}
              aria-current={state.view === view ? "page" : undefined}
              className={cn(
                "press inline-flex h-9 items-center rounded-md px-4 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                state.view === view && "bg-secondary text-foreground",
              )}
            >
              {TEXTS[view].tab}
            </Link>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          {companies.length > 1 ? (
            <nav aria-label="Empresa" className="flex flex-wrap items-center gap-1 text-sm">
              {[{ id: null as number | null, nombre: "Todas las empresas" }, ...companies].map((company) => (
                <Link
                  key={company.id ?? "todas"}
                  href={href(state, { company: company.id, contact: null })}
                  aria-current={state.company === company.id ? "true" : undefined}
                  className={cn(
                    "inline-flex h-9 items-center rounded-lg border px-3 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                    state.company === company.id && "border-transparent bg-secondary text-foreground",
                  )}
                >
                  {company.nombre}
                </Link>
              ))}
            </nav>
          ) : null}
          <PrintButton />
        </div>
      </div>

      {contactName || bucketName ? (
        <div className="flex flex-wrap items-center gap-2 text-sm print:hidden">
          <span className="text-muted-foreground">Filtrado por</span>
          {contactName ? (
            <Link href={href(state, { contact: null })} className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 font-medium outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50">
              {texts.contact}: {contactName}
              <X aria-hidden className="size-3.5" />
              <span className="sr-only">Quitar el filtro</span>
            </Link>
          ) : null}
          {bucketName ? (
            <Link href={href(state, { bucket: null })} className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 font-medium outline-none hover:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/50">
              Vencimiento: {bucketName}
              <X aria-hidden className="size-3.5" />
              <span className="sr-only">Quitar el filtro</span>
            </Link>
          ) : null}
        </div>
      ) : null}

      {total.facturas === 0 && !contactName && !bucketName ? (
        <Alert>
          <AlertTitle>{texts.empty}</AlertTitle>
          <AlertDescription>
            Si esperabas ver facturas, comprueba en Ajustes &gt; Datos que la última sincronización con Odoo ha terminado bien.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={texts.total}
              value={formatEuros(total.pendiente)}
              detail={`${plural(total.facturas, ["factura", "facturas"])} de ${plural(total.contactos, texts.contacts)}.`}
            />
            <Stat
              label="Ya vencido"
              value={formatEuros(total.vencido)}
              tone={Number(total.vencido) > 0 ? "danger" : undefined}
              detail={`${plural(total.facturas_vencidas, ["factura ha", "facturas han"])} pasado su fecha de vencimiento.`}
            />
            <Stat label={texts.soon} value={formatEuros(total.vence_en_7_dias)} detail={`${plural(total.facturas_en_7_dias, ["factura", "facturas"])}. ${texts.soonDetail}`} />
            <Stat
              label="La más antigua"
              value={total.max_dias_vencida > 0 ? `${formatInteger(total.max_dias_vencida)} días` : "En plazo"}
              detail={total.max_dias_vencida > 0 ? "Días que lleva vencida la factura más atrasada." : "Ninguna factura ha pasado su vencimiento."}
            />
          </section>

          <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0">
            <ChartCard
              title="Según vencimiento"
              description="Cuanto más oscuro, más tiempo lleva vencido. Un clic filtra el informe por ese tramo."
              table={{
                columns: ["Tramo", "Pendiente", "Facturas"],
                rows: summary.tramos.map((b) => [b.nombre, formatEuros(b.pendiente), formatInteger(b.facturas)]),
              }}
            >
              <HBarChart rows={aging} label={`${texts.total} según vencimiento`} totalLabel="Sobre el total pendiente" />
            </ChartCard>
            <ChartCard
              title={texts.who}
              description={texts.whoLead}
              table={{
                columns: [texts.contact, "Pendiente", "Vencido", "Facturas"],
                rows: summary.contactos.map((c) => [c.nombre, formatEuros(c.pendiente), formatEuros(c.vencido), formatInteger(c.facturas)]),
              }}
            >
              {contacts.length ? (
                <HBarChart rows={contacts} label={texts.who} totalLabel="Sobre lo mostrado" />
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">Sin datos con este filtro.</p>
              )}
            </ChartCard>
          </div>

          <Priorities summary={summary} state={state} view={state.view} />

          <section aria-label={texts.table} className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
            <SectionTitle
              id="facturas"
              title={`${texts.table}${contactName ? ` de ${contactName}` : ""}`}
              lead="Todas las que tienen saldo hoy, empezando por las que vencieron antes. El número de cada factura abre la factura en Odoo; la tabla se puede ordenar, buscar y exportar a Excel."
            />
            <InvoicesTable
              key={JSON.stringify(request)}
              initial={invoices}
              request={request}
              name={`pendiente-de-${state.view === "cobrar" ? "cobro" : "pago"}-${today}`}
            />
          </section>
        </>
      )}
      <p className="text-[13px] text-muted-foreground">
        Es una foto de la última sincronización con Odoo: una factura cobrada hoy seguirá aquí hasta que se vuelva a sincronizar.
      </p>
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/informes/facturas-pendientes">) {
  return (
    <div className="grid gap-6">
      <header>
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Informe</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.025em]">Facturas pendientes</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Qué falta por cobrar y por pagar, cuánto está ya vencido y con quién, con enlace a cada factura en Odoo para actuar.
        </p>
      </header>
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
