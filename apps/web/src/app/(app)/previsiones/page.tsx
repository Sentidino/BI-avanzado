import { TriangleAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { Simulator } from "@/components/cashflow/simulator";
import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { ForecastChart, TreasuryChart } from "@/components/forecast/charts";
import { RecomputeButton } from "@/components/forecast/recompute-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getCashflowReport } from "@/lib/cashflow";
import { attempt } from "@/lib/engine";
import { getForecasts, type ForecastSeries, type TreasuryForecast } from "@/lib/forecasts";
import {
  formatDate,
  formatDateTime,
  formatDecimal,
  formatEuros,
  formatMonth,
  formatMonthYearShort,
  formatPercent,
} from "@/lib/format";
import { presetRange, todayInMadrid } from "@/lib/periods";
import { hasRole } from "@/lib/roles";
import { noteReportView } from "@/lib/audit-view";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Previsiones" };
const PATH = "/previsiones";

/** El error llega en tanto por uno; aquí solo se le da formato. */
const pct = (value: string | null) => (value === null ? "—" : formatPercent(Number(value) * 100));

function Stat({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: string;
  detail?: React.ReactNode;
  tone?: "danger";
}) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <h3 className="text-sm font-medium text-muted-foreground">{label}</h3>
      <p className={cn("tabular mt-2 text-2xl font-semibold tracking-tight", tone === "danger" && "text-destructive")}>
        {value}
      </p>
      {detail ? <p className="mt-1.5 text-[13px] leading-snug text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

function Notes({ notes }: { notes: string[] }) {
  if (notes.length === 0) return null;
  return (
    <Alert>
      <TriangleAlert />
      <AlertTitle>Cómo leer esta previsión</AlertTitle>
      <AlertDescription>
        <ul className="grid list-disc gap-1 pl-4">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

// --- Resultado y ventas -----------------------------------------------------------------------

function SeriesTabs({ series, selected }: { series: ForecastSeries[]; selected: string }) {
  const groups = [
    { label: "Resultado", items: series.filter((s) => s.familia_id === undefined) },
    { label: "Ventas por familia", items: series.filter((s) => s.familia_id !== undefined) },
  ].filter((group) => group.items.length > 0);
  return (
    <nav aria-label="Serie que se prevé" className="grid gap-2">
      {groups.map((group) => (
        <div key={group.label} className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 w-full text-[13px] text-muted-foreground sm:w-36">{group.label}</span>
          {group.items.map((item) => (
            <Link
              key={item.id}
              href={`${PATH}?serie=${encodeURIComponent(item.id)}`}
              scroll={false}
              aria-current={item.id === selected ? "true" : undefined}
              className={cn(
                "press inline-flex h-9 items-center rounded-lg border px-3 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                item.id === selected && "border-transparent bg-secondary text-foreground",
              )}
            >
              {item.nombre}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

function SeriesPanel({ series }: { series: ForecastSeries }) {
  if (!series.disponible) {
    return (
      <Alert>
        <TriangleAlert />
        <AlertTitle>No hay previsión de {series.nombre.toLowerCase()}</AlertTitle>
        <AlertDescription>
          {series.motivo} Una previsión con tan poca historia sería una cifra sin fundamento, así que no se
          muestra.
        </AlertDescription>
      </Alert>
    );
  }
  const close = series.cierre_ejercicio;
  const year = close ? close.hasta.slice(0, 4) : "";
  const rows = [
    ...series.historia.slice(-12).map((p) => [formatMonth(p.mes), "Real", formatEuros(p.valor), null, null]),
    ...series.puntos.map((p) => [
      formatMonth(p.mes),
      "Previsión",
      formatEuros(p.valor),
      `${formatEuros(p.inf80)} a ${formatEuros(p.sup80)}`,
      `${formatEuros(p.inf95)} a ${formatEuros(p.sup95)}`,
    ]),
  ];
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {close ? (
          <Stat
            label={`Cierre previsto de ${year}`}
            value={formatEuros(close.total)}
            detail={
              <>
                Entre {formatEuros(close.inf80)} y {formatEuros(close.sup80)} con un 80 % de confianza.{" "}
                {formatEuros(close.real)} ya reales y {formatEuros(close.previsto)} previstos en{" "}
                {close.meses_previstos} {close.meses_previstos === 1 ? "mes" : "meses"}.
              </>
            }
          />
        ) : null}
        <Stat
          label="Error histórico (WAPE)"
          value={pct(series.wape)}
          detail={
            <>
              Desviación media al prever los últimos {series.meses_validacion} meses sin haberlos visto.
              {series.mejora_referencia && series.wape_referencia
                ? ` La referencia ingenua falla un ${pct(series.wape_referencia)}.`
                : ""}
            </>
          }
        />
        <Stat
          label="Modelo elegido"
          value={series.modelo_nombre ?? "—"}
          detail={
            series.mejora_referencia
              ? `El de menor error entre los ${series.modelos.filter((m) => m.wape !== null).length} comparados.`
              : "Ningún modelo mejora a la referencia, así que se muestra la referencia."
          }
        />
        <Stat
          label="Historia usada"
          value={`${series.meses_historia} meses`}
          detail={
            series.estacional
              ? "Suficiente para tener en cuenta la estacionalidad."
              : "Con menos de 24 meses no se modela la estacionalidad."
          }
        />
      </div>

      <ChartCard
        title={`${series.nombre}: real y previsión a doce meses`}
        description={`${series.descripcion} La línea discontinua es la previsión y la banda, el margen de error: más ancha cuanto más lejos.`}
        legend={
          <>
            <LegendItem color="var(--chart-1)" label="Real" line />
            <LegendItem color="var(--chart-1)" label="Previsión (línea discontinua)" line />
            <LegendItem color="color-mix(in oklab, var(--chart-1) 35%, transparent)" label="Intervalo al 80 %" />
            <LegendItem color="color-mix(in oklab, var(--chart-1) 16%, transparent)" label="Intervalo al 95 %" />
          </>
        }
        table={{ columns: ["Mes", "Tipo", series.nombre, "Intervalo al 80 %", "Intervalo al 95 %"], rows }}
      >
        <ForecastChart name={series.nombre} history={series.historia} points={series.puntos} />
      </ChartCard>

      <p className="text-[13px] text-muted-foreground">
        {formatMonth(series.mes_en_curso.mes)} lleva {formatEuros(series.mes_en_curso.valor)} contabilizados hasta el{" "}
        {formatDate(series.mes_en_curso.hasta)}. El mes en curso no entra en el modelo porque está a medias.
      </p>

      <Notes notes={series.avisos} />

      <details className="rounded-xl border bg-card px-5 py-4 text-sm">
        <summary className="cursor-pointer font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          Modelos comparados y su error
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="tabular w-full min-w-max text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-4 font-medium">Modelo</th>
                <th scope="col" className="py-2 pr-4 text-right font-medium">Error (WAPE)</th>
                <th scope="col" className="py-2 font-medium">Resultado</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {series.modelos.map((model) => (
                <tr key={model.modelo}>
                  <th scope="row" className="py-2 pr-4 text-left font-normal">{model.nombre}</th>
                  <td className="py-2 pr-4 text-right">{pct(model.wape)}</td>
                  <td className="py-2 text-muted-foreground">
                    {model.modelo === series.modelo
                      ? "Elegido"
                      : model.wape === null
                        ? "No se ha podido validar con esta historia"
                        : "Descartado"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 max-w-[75ch] text-[13px] text-muted-foreground">
          Cada modelo se ajusta sin los últimos {series.meses_validacion} meses y se mide cuánto se desvía al
          preverlos. El WAPE es la suma de esas desviaciones entre el total real: un 10 % significa que, de
          media, se equivoca en 10 de cada 100 euros.
        </p>
      </details>
    </div>
  );
}

// --- Tesorería a 13 semanas -------------------------------------------------------------------

const KIND_LABELS: Record<string, string> = {
  cobros: "Cobro de factura",
  cobros_recurrentes: "Cobro recurrente",
  pagos: "Pago de factura",
  nominas: "Nóminas",
  pagos_recurrentes: "Pago recurrente",
  impuestos: "Impuestos",
};

function TreasuryPanel({ treasury }: { treasury: TreasuryForecast }) {
  const byId = Object.fromEntries(treasury.escenarios.map((s) => [s.id, s]));
  const expected = byId.esperado;
  const prudent = byId.prudente;
  const optimistic = byId.optimista;
  if (!expected || !prudent || !optimistic) return null;
  const week = (n: number | null) => treasury.semanas.find((w) => w.semana === n);
  const shortfall = week(prudent.semana_descubierto);
  const lowest = week(expected.semana_minima);
  const error = treasury.error_historico;
  const scenarioRows = treasury.semanas.map((w, index) => [
    `Semana ${w.semana} (hasta ${formatDate(w.hasta)})`,
    formatEuros(prudent.semanas[index]?.saldo ?? "0"),
    formatEuros(expected.semanas[index]?.saldo ?? "0"),
    formatEuros(optimistic.semanas[index]?.saldo ?? "0"),
  ]);
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Caja y bancos hoy" value={formatEuros(treasury.saldo_inicial)} detail={`A ${formatDate(treasury.fecha)}, según la última sincronización.`} />
        <Stat
          label="Saldo previsto en 13 semanas"
          value={formatEuros(expected.saldo_final)}
          detail={`Entre ${formatEuros(prudent.saldo_final)} (prudente) y ${formatEuros(optimistic.saldo_final)} (optimista).`}
        />
        <Stat
          label="Punto más bajo (esperado)"
          value={formatEuros(expected.saldo_minimo)}
          tone={Number(expected.saldo_minimo) < 0 ? "danger" : undefined}
          detail={
            shortfall
              ? `En el escenario prudente la caja queda en negativo la semana ${shortfall.semana} (del ${formatDate(shortfall.desde)}).`
              : lowest
                ? `En la semana ${lowest.semana}. Ningún escenario deja la caja en negativo.`
                : undefined
          }
        />
        <Stat
          label="Error histórico de las fechas"
          value={error ? `± ${formatDecimal(error.desviacion_media_dias)} días` : "Sin medir"}
          detail={
            error
              ? `Desviación media entre el día previsto y el día real de cobro en ${error.facturas} facturas de los últimos seis meses. El ${formatPercent(error.en_su_semana_pct)} se cobró en su semana.`
              : "Aún no hay suficientes cobros conciliados para medirlo."
          }
        />
      </div>

      <ChartCard
        title="Saldo de caja previsto, semana a semana"
        description="Saldo de hoy más los cobros y pagos pendientes, colocados en la fecha en que cada cliente y proveedor suele pagar de verdad, más los pagos recurrentes."
        legend={
          <>
            <LegendItem color="var(--chart-1)" label="Esperado" line />
            <LegendItem color="var(--chart-2)" label="Prudente" line />
            <LegendItem color="var(--chart-3)" label="Optimista" line />
          </>
        }
        table={{ columns: ["Semana", "Prudente", "Esperado", "Optimista"], rows: scenarioRows }}
      >
        <TreasuryChart scenarios={treasury.escenarios} opening={treasury.saldo_inicial} weeks={treasury.semanas} date={treasury.fecha} />
      </ChartCard>

      <ul className="grid gap-2 text-[13px] text-muted-foreground sm:grid-cols-3">
        {treasury.escenarios.map((scenario) => (
          <li key={scenario.id}>
            <strong className="font-semibold text-foreground">{scenario.nombre}.</strong> {scenario.descripcion}
          </li>
        ))}
      </ul>

      <section aria-labelledby="semanas" className="rounded-xl border bg-card p-5 sm:p-6">
        <h3 id="semanas" className="text-base font-semibold tracking-tight">Entradas y salidas del escenario esperado</h3>
        <div className="relative mt-3 overflow-x-auto">
          <table className="tabular w-full min-w-max text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-4 font-medium">Semana</th>
                {["Cobros", "Cobros recurrentes", "Pagos", "Nóminas", "Pagos recurrentes", "Impuestos", "Saldo final"].map((column) => (
                  <th key={column} scope="col" className="py-2 pl-4 text-right font-medium">{column}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {expected.semanas.map((row, index) => {
                const dates = treasury.semanas[index];
                return (
                  <tr key={row.semana}>
                    <th scope="row" className="py-2 pr-4 text-left font-normal whitespace-nowrap">
                      {row.semana} <span className="text-muted-foreground">· {dates ? `${formatDate(dates.desde)} – ${formatDate(dates.hasta)}` : ""}</span>
                    </th>
                    {[row.cobros, row.cobros_recurrentes, row.pagos, row.nominas, row.pagos_recurrentes, row.impuestos].map((value, column) => (
                      <td key={column} className={cn("py-2 pl-4 text-right", Number(value) === 0 && "text-muted-foreground")}>
                        {Number(value) === 0 ? "—" : formatEuros(value)}
                      </td>
                    ))}
                    <td className={cn("py-2 pl-4 text-right font-semibold", Number(row.saldo) < 0 && "text-destructive")}>{formatEuros(row.saldo)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
        <section aria-labelledby="recurrentes" className="rounded-xl border bg-card p-5 sm:p-6">
          <h3 id="recurrentes" className="text-base font-semibold tracking-tight">Recurrentes detectados</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Aún no están facturados, pero se repiten todos los meses. Van marcados como estimación.
          </p>
          {treasury.recurrentes.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No se ha detectado ningún pago ni cobro que se repita cada mes.</p>
          ) : (
            <ul className="mt-3 divide-y text-sm">
              {treasury.recurrentes.map((item) => (
                <li key={`${item.tipo}-${item.concepto}`} className="flex items-baseline justify-between gap-4 py-2.5">
                  <span className="min-w-0">
                    <span className="font-medium">{item.concepto}</span>{" "}
                    <span className="text-muted-foreground">· {KIND_LABELS[item.tipo] ?? item.tipo}</span>
                    <span className="block text-[13px] text-muted-foreground">{item.detalle}</span>
                  </span>
                  <span className="tabular shrink-0 font-medium">
                    {item.importe_mensual ? `${formatEuros(item.importe_mensual)} al mes` : "Trimestral"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="partidas" className="rounded-xl border bg-card p-5 sm:p-6">
          <h3 id="partidas" className="text-base font-semibold tracking-tight">Mayores movimientos previstos</h3>
          <p className="mt-1 text-sm text-muted-foreground">Escenario esperado, de mayor a menor importe.</p>
          <div className="relative mt-3 max-h-96 overflow-auto">
            <table className="tabular w-full min-w-max text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">Fecha prevista</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Concepto</th>
                  <th scope="col" className="py-2 text-right font-medium">Importe</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {treasury.partidas.slice(0, 25).map((item, index) => (
                  <tr key={index}>
                    <td className="py-2 pr-4 whitespace-nowrap">{formatDate(item.fecha)}</td>
                    <th scope="row" className="py-2 pr-4 text-left font-normal">
                      {item.contacto ?? KIND_LABELS[item.tipo] ?? item.tipo}
                      <span className="block text-[13px] text-muted-foreground">
                        {item.concepto}
                        {item.estimado ? " · estimación" : ` · vence el ${formatDate(item.vencimiento)}`}
                      </span>
                    </th>
                    <td className={cn("py-2 text-right font-medium", Number(item.importe) < 0 && "text-destructive")}>
                      {formatEuros(item.importe)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <p className="max-w-[80ch] text-[13px] text-muted-foreground">
        Retraso medio medido: los clientes pagan {formatDecimal(treasury.supuestos.retraso_cobro_dias)} días después
        del vencimiento ({treasury.supuestos.facturas_cobradas} facturas de {treasury.supuestos.clientes_con_historial}{" "}
        clientes en el último año) y a los proveedores se les paga{" "}
        {formatDecimal(treasury.supuestos.retraso_pago_dias)} días después ({treasury.supuestos.facturas_pagadas}{" "}
        facturas). Quien no tiene historial usa la media.
      </p>

      <Notes notes={treasury.avisos} />
    </div>
  );
}

// --- Página -----------------------------------------------------------------------------------

async function Report({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  const raw = await searchParams;
  await noteReportView(user, "previsiones", raw);
  const wanted = Array.isArray(raw.serie) ? raw.serie[0] : raw.serie;
  const admin = hasRole(user.role, "cliente_admin");
  const today = todayInMadrid();
  const period = presetRange("12m", today);

  const loaded = await attempt(
    Promise.all([getForecasts(user.tenantId), getCashflowReport(user.tenantId, { periodo: period, empresas: [] })]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={PATH} />;
  const [forecasts, { meta, informe: report }] = loaded.data;

  if (forecasts.series.length === 0 && !forecasts.tesoreria) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay previsiones calculadas</AlertTitle>
        <AlertDescription>
          <p>
            Las previsiones se calculan al terminar cada sincronización con Odoo.{" "}
            {admin ? "También puedes calcularlas ahora." : "Aparecerán tras la próxima sincronización."}
          </p>
          {admin ? (
            <div className="mt-3">
              <RecomputeButton label="Calcular ahora" />
            </div>
          ) : null}
        </AlertDescription>
      </Alert>
    );
  }

  const selected = forecasts.series.find((s) => s.id === wanted) ?? forecasts.series[0];
  const reference = meta.periodo_referencia;
  return (
    <div className="grid gap-10 [&>*]:min-w-0">
      <div className="-mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">
          {forecasts.calculado ? `Calculadas el ${formatDateTime(forecasts.calculado)}. ` : ""}
          Se rehacen solas al terminar cada sincronización. Suman todas las empresas.
        </p>
        {admin ? <RecomputeButton /> : null}
      </div>

      {selected ? (
        <section aria-label="Previsión de resultado y ventas" className="grid gap-5 [&>*]:min-w-0">
          <SectionTitle
            id="resultado"
            title="Resultado y ventas"
            lead="Previsión estadística a doce meses. Se comparan varios modelos y se enseña el que menos se ha equivocado, con su error a la vista."
          />
          <SeriesTabs series={forecasts.series} selected={selected.id} />
          <SeriesPanel key={selected.id} series={selected} />
        </section>
      ) : null}

      {forecasts.tesoreria ? (
        <section aria-label="Previsión de tesorería" className="grid gap-5 [&>*]:min-w-0">
          <SectionTitle
            id="tesoreria"
            title="Tesorería a 13 semanas"
            lead="No es estadística: parte de lo que ya está facturado y de cuándo paga de verdad cada cliente. Sirve para ver venir una semana apretada."
          />
          <TreasuryPanel treasury={forecasts.tesoreria} />
        </section>
      ) : null}

      {report ? (
        <section aria-label="Simulador" className="grid gap-5 [&>*]:min-w-0">
          <SectionTitle
            id="simulador"
            title="¿Y si cambia algo?"
            lead="Cambia el crecimiento de las ventas, los días de cobro o añade un gasto nuevo y mira el efecto sobre el resultado y la caja a doce meses."
          />
          <Simulator
            initial={{ caja: report.caja, proyeccion: report.proyeccion, decisiones: report.decisiones }}
            period={period}
            companies={[]}
            referenceLabel={
              reference
                ? `${formatMonthYearShort(reference.desde)} – ${formatMonthYearShort(reference.hasta)}`
                : "los últimos meses"
            }
            startDate={reference?.hasta ?? period.hasta}
            startDateLabel={formatDate(reference?.hasta ?? period.hasta)}
          />
        </section>
      ) : null}
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/previsiones">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Previsiones"
        lead="Cómo cerrará el año y cómo estará la caja en las próximas semanas. Cada previsión enseña cuánto se ha equivocado antes, para que sepas cuánto fiarte."
      />
      <Suspense fallback={null}>
        <AllCompaniesNotice what="La previsión de cierre del año" detail="La tesorería a 13 semanas sí es solo de la empresa seleccionada." />
      </Suspense>
      <Suspense fallback={<DashboardSkeleton />}>
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
