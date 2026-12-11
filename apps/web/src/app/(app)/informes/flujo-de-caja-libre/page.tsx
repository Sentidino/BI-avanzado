import { ArrowDownRight, ArrowRight, ArrowUpRight, CircleCheck, TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import {
  BridgeChart,
  CashBalanceChart,
  FreeCashFlowChart,
  HBarChart,
  type HBarRow,
} from "@/components/cashflow/charts";
import { SEVERITY } from "@/components/cashflow/decisions";
import { Simulator } from "@/components/cashflow/simulator";
import { PrintButton } from "@/components/dashboard/print-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getCashflowReport, type CashflowKpi, type CashflowMeta, type CashflowReport } from "@/lib/cashflow";
import { EngineError } from "@/lib/engine";
import {
  formatDate,
  formatDateTime,
  formatDays,
  formatDecimal,
  formatEuros,
  formatEurosExact,
  formatMonth,
  formatMonthYearShort,
  formatValue,
} from "@/lib/format";
import { parsePeriod, PRESETS, todayInMadrid, type PeriodRange } from "@/lib/periods";
import { noteReportView } from "@/lib/audit-view";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Flujo de caja libre" };

const PATH = "/informes/flujo-de-caja-libre";
type Search = { periodo?: string; desde?: string; hasta?: string; empresa?: string };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

// --- Filtros --------------------------------------------------------------------------------

function Filters({
  meta,
  preset,
  range,
  company,
}: {
  meta: CashflowMeta;
  preset: string;
  range: PeriodRange;
  company: number | null;
}) {
  const field =
    "h-9 rounded-md border border-input bg-card px-2.5 text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
  const companyQuery = company ? `&empresa=${company}` : "";
  return (
    <div data-filter-bar className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <nav aria-label="Periodo" className="flex max-w-full overflow-x-auto rounded-lg border bg-card p-0.5">
        {PRESETS.map((item) => (
          <Link
            key={item.id}
            href={`${PATH}?periodo=${item.id}${companyQuery}`}
            aria-current={preset === item.id ? "true" : undefined}
            className={cn(
              "inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
              preset === item.id && "bg-secondary text-foreground",
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      <form action={PATH} method="get" className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs text-muted-foreground">
          Desde
          <input type="date" name="desde" defaultValue={range.desde} required className={cn(field, "tabular text-foreground")} />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          Hasta
          <input type="date" name="hasta" defaultValue={range.hasta} required className={cn(field, "tabular text-foreground")} />
        </label>
        {meta.empresas.length > 1 ? (
          <label className="grid gap-1 text-xs text-muted-foreground">
            Empresa
            <select name="empresa" defaultValue={company ?? ""} className={cn(field, "max-w-48 text-foreground")}>
              <option value="">Todas</option>
              {meta.empresas.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.nombre}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button type="submit" variant="outline" size="sm" className="h-9">
          Aplicar
        </Button>
      </form>
      <div className="ml-auto">
        <PrintButton />
      </div>
    </div>
  );
}

// --- Indicadores ----------------------------------------------------------------------------

function Delta({ kpi }: { kpi: CashflowKpi }) {
  if (kpi.variacion === null || kpi.anterior === null) {
    return <span className="text-xs text-muted-foreground">Sin periodo anterior comparable</span>;
  }
  const change = Number(kpi.variacion);
  const good =
    kpi.sentido === "neutro" || change === 0 ? null : (change > 0) === (kpi.sentido === "sube_bueno");
  const Icon = change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : ArrowRight;
  const amount =
    kpi.unidad === "porcentaje"
      ? `${formatDecimal(Math.abs(change))} pt`
      : formatValue(String(Math.abs(change)), kpi.unidad);
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 font-semibold",
          good === true && "text-success",
          good === false && "text-destructive",
          good === null && "text-foreground",
        )}
      >
        <Icon aria-hidden className="size-3.5" />
        {change > 0 ? "+" : change < 0 ? "−" : ""}
        {amount}
      </span>
      frente a {formatValue(kpi.anterior, kpi.unidad)} del periodo anterior
    </span>
  );
}

function Kpis({ report }: { report: CashflowReport }) {
  const byId = new Map(report.indicadores.map((kpi) => [kpi.id, kpi]));
  const hero = byId.get("flujo_caja_libre");
  const rest = ["flujo_caja_operativo", "ebitda", "conversion_caja", "inversiones", "variacion_tesoreria"]
    .map((id) => byId.get(id))
    .filter((kpi): kpi is CashflowKpi => kpi !== undefined);
  const { caja } = report;
  return (
    <section aria-label="Indicadores" className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {hero ? (
        <div className="flex flex-col justify-between gap-8 rounded-xl border bg-card p-6 sm:p-7">
          <div>
            <h2 className="text-sm font-medium text-muted-foreground">{hero.nombre}</h2>
            <p className="mt-3 text-[clamp(2.5rem,6vw,3.5rem)] leading-none font-semibold tracking-[-0.035em]">
              {formatValue(hero.valor, hero.unidad)}
            </p>
            <div className="mt-3">
              <Delta kpi={hero} />
            </div>
            <p className="mt-4 max-w-[46ch] text-sm text-muted-foreground">{hero.descripcion}</p>
          </div>
          <dl className="grid grid-cols-2 gap-6 border-t pt-5">
            <div>
              <dt className="text-xs text-muted-foreground">Caja y bancos hoy</dt>
              <dd className="mt-1 text-xl font-semibold tracking-tight">{formatEuros(caja.actual)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Autonomía al ritmo actual</dt>
              <dd className="mt-1 text-xl font-semibold tracking-tight">
                {caja.autonomia_meses !== null
                  ? `${formatDecimal(caja.autonomia_meses)} meses`
                  : Number(caja.flujo_caja_libre_mensual) >= 0
                    ? "No consume caja"
                    : "Sin caja"}
              </dd>
            </div>
          </dl>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rest.map((kpi) => (
          <div key={kpi.id} className="rounded-xl border bg-card p-5" title={kpi.descripcion}>
            <h2 className="text-sm font-medium text-muted-foreground">{kpi.nombre}</h2>
            <p className="mt-2 text-2xl font-semibold tracking-tight">{formatValue(kpi.valor, kpi.unidad)}</p>
            <div className="mt-2">
              <Delta kpi={kpi} />
            </div>
          </div>
        ))}
        <div className="rounded-xl border bg-card p-5" title="Ingresos mensuales a partir de los cuales el EBITDA es positivo, con el margen y los gastos de los últimos meses.">
          <h2 className="text-sm font-medium text-muted-foreground">Punto de equilibrio</h2>
          <p className="mt-2 text-2xl font-semibold tracking-tight">
            {caja.punto_equilibrio_mensual !== null ? formatEuros(caja.punto_equilibrio_mensual) : "—"}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            al mes. Ahora se ingresan {formatEuros(caja.ingresos_mensuales)}.
          </p>
        </div>
      </div>
    </section>
  );
}

/** Lo más urgente, arriba del todo, con enlace al detalle. */
function Headline({ report }: { report: CashflowReport }) {
  const top = report.decisiones.slice(0, 3);
  if (top.length === 0) return null;
  return (
    <a
      href="#decisiones"
      className="group block rounded-xl border bg-card px-5 py-4 transition-colors outline-none hover:bg-accent/40 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex items-center justify-between gap-4 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Lo más importante
        <span className="inline-flex items-center gap-1 font-medium tracking-normal normal-case group-hover:text-foreground">
          Ver qué decidir <ArrowRight aria-hidden className="size-3.5" />
        </span>
      </span>
      <ul className="mt-2.5 grid gap-x-8 gap-y-2 md:grid-cols-3">
        {top.map((decision) => {
          const { Icon, tone } = SEVERITY[decision.severidad];
          return (
            <li key={decision.id} className="flex items-start gap-2 text-sm font-medium">
              <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
              <span>
                <span className="sr-only">{SEVERITY[decision.severidad].label}: </span>
                {decision.titulo}
              </span>
            </li>
          );
        })}
      </ul>
    </a>
  );
}

// --- Secciones ------------------------------------------------------------------------------

function Bridge({ report }: { report: CashflowReport }) {
  const { puente } = report;
  return (
    <ChartCard
      title="Del EBITDA a la caja"
      description={
        <>
          Por qué el beneficio no coincide con lo que entra en el banco. La caja pasó de{" "}
          <strong className="font-semibold text-foreground">{formatEuros(puente.caja_inicial)}</strong> a{" "}
          <strong className="font-semibold text-foreground">{formatEuros(puente.caja_final)}</strong>.
        </>
      }
      legend={
        <>
          <LegendItem color="var(--chart-positive)" label="Aporta caja" />
          <LegendItem color="var(--chart-negative)" label="Consume caja" />
          <LegendItem color="var(--chart-total)" label="Subtotal" />
        </>
      }
      table={{
        columns: ["Concepto", "Importe"],
        rows: puente.pasos.map((step) => [
          step.tipo === "paso" ? `   ${step.nombre}` : step.nombre.toUpperCase(),
          formatEurosExact(step.valor),
        ]),
      }}
    >
      <BridgeChart steps={puente.pasos} />
      <p className="mt-4 flex items-start gap-2 text-[13px] text-muted-foreground">
        {puente.cuadra ? (
          <>
            <CircleCheck aria-hidden className="mt-px size-4 shrink-0 text-status-good" />
            El puente cuadra al céntimo con la variación del saldo de bancos.
          </>
        ) : (
          <>
            <TriangleAlert aria-hidden className="mt-px size-4 shrink-0 text-status-warning" />
            Hay movimientos de cuentas sin línea asignada. Revísalas en Ajustes &gt; Plan de cuentas.
          </>
        )}
      </p>
    </ChartCard>
  );
}

function Evolution({ report }: { report: CashflowReport }) {
  const rows = report.evolucion;
  const show = (value: string | null) => (value === null ? null : formatEuros(value));
  return (
    <ChartCard
      title="Evolución de los últimos doce meses"
      description="Cuando la barra queda por debajo de la línea, parte del EBITDA de ese mes no llegó a caja."
      legend={
        <>
          <LegendItem color="var(--chart-positive)" label="Flujo de caja libre positivo" />
          <LegendItem color="var(--chart-negative)" label="Flujo de caja libre negativo" />
          <LegendItem color="var(--chart-total)" label="EBITDA" line />
        </>
      }
      table={{
        columns: ["Mes", "EBITDA", "Caja operativa", "Inversiones", "Caja libre", "Saldo de caja"],
        rows: rows.map((row) => [
          formatMonth(row.mes),
          show(row.ebitda),
          show(row.flujo_caja_operativo),
          show(row.inversiones),
          show(row.flujo_caja_libre),
          show(row.tesoreria),
        ]),
      }}
    >
      <FreeCashFlowChart rows={rows} />
      <h3 className="mt-6 mb-1 text-sm font-medium text-muted-foreground">Saldo de caja y bancos a fin de mes</h3>
      <CashBalanceChart rows={rows} />
    </ChartCard>
  );
}

const AGING_TONES: HBarRow["tone"][] = ["neutral", 0, 1, 2, 3];

function WorkingCapital({ report }: { report: CashflowReport }) {
  const wc = report.circulante;
  const aging: HBarRow[] = wc.antiguedad_cobro.map((row) => ({
    nombre: row.nombre,
    valor: row.valor,
    tone: row.id === "0_no_vencido" ? "neutral" : (AGING_TONES[Number(String(row.id).charAt(0))] ?? 3),
  }));
  const debtors: HBarRow[] = wc.mayores_deudores.map((row) => ({ nombre: row.nombre, valor: row.valor, tone: 1 }));
  const stat = (label: string, value: string, note: string) => (
    <div className="rounded-xl border bg-card p-5">
      <h3 className="text-sm font-medium text-muted-foreground">{label}</h3>
      <p className="mt-2 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{note}</p>
    </div>
  );
  return (
    <section aria-labelledby="circulante-titulo" className="grid gap-3">
      <div>
        <h2 id="circulante-titulo" className="text-xl font-semibold tracking-tight">
          Dónde está la caja que falta
        </h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
          El dinero ganado y aún no cobrado, y el plazo que dan los proveedores. Foto de hoy.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {stat("Pendiente de cobro", wc.pendiente_cobro ? formatEuros(wc.pendiente_cobro) : "—", "Facturas emitidas sin cobrar.")}
        {stat("Plazo medio de cobro", wc.periodo_medio_cobro ? formatDays(wc.periodo_medio_cobro) : "—", "Días que tarda un cliente en pagar.")}
        {stat("Pendiente de pago", wc.pendiente_pago ? formatEuros(wc.pendiente_pago) : "—", "Facturas de proveedores sin pagar.")}
        {stat("Plazo medio de pago", wc.periodo_medio_pago ? formatDays(wc.periodo_medio_pago) : "—", "Días que se tarda en pagar a un proveedor.")}
      </div>
      <div className="grid gap-3 lg:grid-cols-2 [&>*]:min-w-0">
        <ChartCard
          title="Cobros pendientes por antigüedad"
          description="Cuánto lleva vencido lo que deben los clientes."
          table={{ columns: ["Tramo", "Importe"], rows: aging.map((row) => [row.nombre, formatEurosExact(row.valor)]) }}
        >
          {aging.length ? (
            <HBarChart rows={aging} label="Cobros pendientes por tramo de antigüedad" totalLabel="Sobre lo pendiente" />
          ) : (
            <p className="text-sm text-muted-foreground">No hay facturas pendientes de cobro.</p>
          )}
        </ChartCard>
        <ChartCard
          title="Quién debe más"
          description="Los clientes con más saldo pendiente."
          table={{ columns: ["Cliente", "Importe"], rows: debtors.map((row) => [row.nombre, formatEurosExact(row.valor)]) }}
        >
          {debtors.length ? (
            <HBarChart rows={debtors} label="Clientes con más saldo pendiente" totalLabel="Sobre estos clientes" />
          ) : (
            <p className="text-sm text-muted-foreground">Ningún cliente tiene saldo pendiente.</p>
          )}
        </ChartCard>
      </div>
    </section>
  );
}

function Method({ meta }: { meta: CashflowMeta }) {
  return (
    <details className="group rounded-xl border bg-card px-5 py-4 text-sm">
      <summary className="cursor-pointer font-medium outline-none select-none focus-visible:underline">
        Cómo se ha calculado
      </summary>
      <div className="mt-4 grid max-w-[75ch] gap-3 text-muted-foreground">
        <p>
          <strong className="font-medium text-foreground">Flujo de caja operativo</strong> = EBITDA + otros
          resultados − impuesto sobre beneficios − variación del circulante (clientes, existencias,
          proveedores y otros saldos corrientes).
        </p>
        <p>
          <strong className="font-medium text-foreground">Flujo de caja libre</strong> = flujo de caja
          operativo − inversiones. Las inversiones son la variación del inmovilizado neto más las
          amortizaciones del periodo.
        </p>
        <p>
          <strong className="font-medium text-foreground">Variación de caja</strong> = flujo de caja libre
          + resultado financiero + financiación neta. Se comprueba contra el saldo real de bancos.
        </p>
        <p>
          Todas las cifras salen de los asientos contabilizados de Odoo, copiados en la última
          sincronización. El método es el indirecto: parte del resultado y lo ajusta con los cambios del
          balance.
          {meta.periodo_referencia
            ? ` El ritmo actual se mide de ${formatDate(meta.periodo_referencia.desde)} a ${formatDate(meta.periodo_referencia.hasta)}.`
            : ""}
        </p>
      </div>
    </details>
  );
}

// --- Página ---------------------------------------------------------------------------------

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const raw = await searchParams;
  await noteReportView(user, "flujo-de-caja-libre", raw);
  const search: Search = {
    periodo: first(raw.periodo),
    desde: first(raw.desde),
    hasta: first(raw.hasta),
    empresa: first(raw.empresa),
  };
  const { preset, range } = parsePeriod(search, todayInMadrid());
  const company = /^\d{1,9}$/.test(search.empresa ?? "") ? Number(search.empresa) : null;
  const companies = company ? [company] : [];

  let meta: CashflowMeta;
  let report: CashflowReport | null;
  try {
    ({ meta, informe: report } = await getCashflowReport(user.tenantId, { periodo: range, empresas: companies }));
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return (
      <Alert variant="destructive">
        <AlertTitle>No se ha podido calcular el informe</AlertTitle>
        <AlertDescription>{error.message}</AlertDescription>
      </Alert>
    );
  }

  const reference = meta.periodo_referencia;
  const referenceLabel = reference
    ? `${formatMonthYearShort(reference.desde)} – ${formatMonthYearShort(reference.hasta)}`
    : "los últimos meses";

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <Filters meta={meta} preset={preset} range={range} company={company} />
      <p className="-mt-2 text-[13px] text-muted-foreground">
        Del {formatDate(range.desde)} al {formatDate(range.hasta)}
        {meta.ultima_sincronizacion ? ` · Datos de Odoo a ${formatDateTime(meta.ultima_sincronizacion)}` : ""}
        {meta.fiable ? "" : " · El último cuadre con Odoo tiene diferencias"}
      </p>
      {report ? (
        <>
          {meta.meses_de_historia !== undefined && meta.meses_de_historia < 6 ? (
            <Alert>
              <TriangleAlert />
              <AlertTitle>Hay poca historia todavía</AlertTitle>
              <AlertDescription>
                Solo hay {meta.meses_de_historia} {meta.meses_de_historia === 1 ? "mes" : "meses"} de contabilidad.
                Las medias y la proyección mejorarán a medida que se acumulen meses.
              </AlertDescription>
            </Alert>
          ) : null}
          <Headline report={report} />
          <Kpis report={report} />
          <Bridge report={report} />
          <Evolution report={report} />
          <WorkingCapital report={report} />
          <div className="grid gap-6 [&>*]:min-w-0">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">Hacia dónde va la caja</h2>
              <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
                Tres escenarios a doce meses. Prueba una contratación, una inversión o un cambio en los
                plazos de cobro y mira el efecto antes de decidir.
              </p>
            </div>
            <Simulator
              key={`${range.desde}-${range.hasta}-${company ?? "todas"}`}
              initial={{ caja: report.caja, proyeccion: report.proyeccion, decisiones: report.decisiones }}
              period={range}
              companies={companies}
              referenceLabel={referenceLabel}
              startDate={reference?.hasta ?? range.hasta}
              startDateLabel={formatDate(reference?.hasta ?? range.hasta)}
            />
          </div>
          <Method meta={meta} />
        </>
      ) : (
        <Alert>
          <AlertTitle>Todavía no hay contabilidad que analizar</AlertTitle>
          <AlertDescription>
            Conecta Odoo y lanza la primera sincronización en Ajustes &gt; Datos. El informe aparecerá en
            cuanto haya asientos contabilizados.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-6" aria-busy="true" aria-label="Calculando el informe">
      <div className="h-9 w-full max-w-xl animate-pulse rounded-lg bg-muted" />
      <div className="grid gap-3 lg:grid-cols-[5fr_7fr]">
        <div className="h-72 animate-pulse rounded-xl bg-muted" />
        <div className="h-72 animate-pulse rounded-xl bg-muted" />
      </div>
      <div className="h-96 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/informes/flujo-de-caja-libre">) {
  return (
    <div className="grid gap-6">
      <header>
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Informe</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.025em]">Flujo de caja libre</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Cuánta caja genera de verdad el negocio, dónde se queda por el camino y qué pasará en los
          próximos doce meses según lo que decidas.
        </p>
      </header>
      <Suspense fallback={<Skeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
