import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AskExpert } from "@/components/bi-plus/ask-expert";
import { DataFooter, FilterBar } from "@/components/dashboard/filter-bar";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getCompanies } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { engineFilters, parseFilters } from "@/lib/filters";
import { formatDate, formatEurosExact, formatPercent, formatValue } from "@/lib/format";
import { queryMetrics } from "@/lib/metrics";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Pérdidas y ganancias" };

const PATH = "/informes/perdidas-y-ganancias";
/** Cuenta de resultados, en el orden del Plan General Contable. `strong`: subtotal. */
const LINES: { id: string; label: string; strong?: boolean }[] = [
  { id: "ingresos", label: "Ingresos de explotación" },
  { id: "otros_ingresos", label: "Otros ingresos de explotación" },
  { id: "coste_ventas", label: "Coste de ventas" },
  { id: "margen_bruto", label: "Margen bruto", strong: true },
  { id: "gastos_personal", label: "Gastos de personal" },
  { id: "otros_gastos_explotacion", label: "Otros gastos de explotación" },
  { id: "ebitda", label: "EBITDA", strong: true },
  { id: "amortizaciones", label: "Amortizaciones y deterioros" },
  { id: "resultado_explotacion", label: "Resultado de explotación", strong: true },
  { id: "resultado_financiero", label: "Resultado financiero" },
  { id: "otros_resultados", label: "Otros resultados" },
  { id: "resultado_antes_impuestos", label: "Resultado antes de impuestos", strong: true },
  { id: "impuesto_beneficios", label: "Impuesto sobre beneficios" },
  { id: "resultado_neto", label: "Resultado del periodo", strong: true },
];
const HEADLINE = [
  { id: "ingresos", label: "Ingresos" },
  { id: "margen_bruto_pct", label: "Margen bruto" },
  { id: "ebitda", label: "EBITDA" },
  { id: "resultado_neto", label: "Resultado del periodo" },
];
const METRICS = [...LINES.map((line) => line.id), "margen_bruto_pct", "ebitda_pct"];
const QUESTIONS = [
  "Resume la cuenta de pérdidas y ganancias de este periodo para la dirección y dime qué mirar primero.",
  "¿Por qué ha cambiado el margen frente a la comparación? Separa precio, coste, volumen y mezcla.",
  "¿Qué partidas pesan más en el resultado y cuáles han empeorado?",
  "¿Qué debería revisar un auditor en esta cuenta de resultados antes de fiarse de ella?",
];

function Delta({ absolute, percent, unit }: { absolute: string | null | undefined; percent: string | null | undefined; unit: "moneda" | "porcentaje" }) {
  if (absolute === null || absolute === undefined) return <span className="text-muted-foreground">Sin comparación</span>;
  const sign = Number(absolute) > 0 ? "+" : "";
  return (
    <span className="tabular-nums">
      {sign}
      {unit === "moneda" ? formatEurosExact(absolute) : `${formatValue(absolute, "porcentaje")} pt`}
      {percent !== null && percent !== undefined && unit === "moneda" ? ` (${sign}${formatPercent(percent)})` : ""}
    </span>
  );
}

async function Report({ search }: { search: PageProps<"/informes/perdidas-y-ganancias">["searchParams"] }) {
  // Primero la sesión (dato dinámico) y después la fecha de hoy: Next no admite `new Date()` antes.
  const user = await getCurrentUser();
  const raw = await search;
  const state = parseFilters(raw, todayInMadrid());
  const base = { metricas: METRICS, periodo: state.range, filtros: engineFilters(state) };
  const loaded = await attempt(
    Promise.all([
      getCompanies(user.tenantId),
      queryMetrics(user.tenantId, { ...base, comparacion: state.comparison }),
      queryMetrics(user.tenantId, { ...base, granularidad: state.grain }),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={PATH} />;
  const [companies, totals, series] = loaded.data;
  const row = totals.filas[0];
  const meta = totals.metadatos;
  const comparing = meta.comparacion !== null && row?.comparacion !== undefined;
  return (
    <div className="grid gap-8">
      <FilterBar path={PATH} state={state} companies={companies} />
      {!meta.fiable ? (
        <Alert>
          <AlertTitle>Datos pendientes de revisar</AlertTitle>
          <AlertDescription>Hay cuentas sin línea asignada en el Plan de cuentas o la sincronización no está al día: las cifras pueden estar incompletas.</AlertDescription>
        </Alert>
      ) : null}
      {!row ? (
        <Alert>
          <AlertTitle>No hay datos en este periodo</AlertTitle>
          <AlertDescription>Cambia el periodo o sincroniza con Odoo.</AlertDescription>
        </Alert>
      ) : (
        <>
          <section aria-labelledby="resumen" className="grid gap-4">
            <SectionTitle id="resumen" title="Resumen" lead={`Del ${formatDate(meta.periodo.desde)} al ${formatDate(meta.periodo.hasta)}${comparing ? `, frente a ${meta.comparacion}` : ""}.`} />
            <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              {HEADLINE.map((item) => {
                const unit = item.id === "margen_bruto_pct" ? "porcentaje" : "moneda";
                return (
                  <div key={item.id} className="rounded-xl border bg-card p-4">
                    <dt className="text-muted-foreground">{item.label}</dt>
                    <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatValue(row.valores[item.id] ?? null, unit)}</dd>
                    <dd className="mt-1 text-xs">{comparing ? <Delta absolute={row.variacion?.[item.id]?.absoluta} percent={row.variacion?.[item.id]?.porcentaje} unit={unit} /> : <span className="text-muted-foreground">Sin comparación</span>}</dd>
                  </div>
                );
              })}
            </dl>
          </section>

          <section aria-labelledby="detalle" className="grid gap-4">
            <SectionTitle id="detalle" title="Informe detallado" lead="Cada línea de la cuenta de resultados con su subtotal. Los gastos se muestran en positivo y los subtotales los calcula el motor." />
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
                <caption className="sr-only">Cuenta de pérdidas y ganancias del periodo</caption>
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="sticky left-0 bg-card px-3 py-2 text-left font-medium">
                      Concepto
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Periodo
                    </th>
                    {comparing ? (
                      <>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          Comparación
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">
                          Variación
                        </th>
                      </>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {LINES.map((line) => (
                    <tr key={line.id} className={cn("border-b last:border-0", line.strong && "bg-muted/40 font-semibold")}>
                      <th scope="row" className="sticky left-0 bg-inherit px-3 py-1.5 text-left font-normal whitespace-nowrap">
                        {line.label}
                      </th>
                      <td className="px-3 py-1.5 text-right whitespace-nowrap">{formatValue(row.valores[line.id] ?? null, "moneda")}</td>
                      {comparing ? (
                        <>
                          <td className="px-3 py-1.5 text-right whitespace-nowrap">{formatValue(row.comparacion?.[line.id] ?? null, "moneda")}</td>
                          <td className="px-3 py-1.5 text-right whitespace-nowrap">
                            <Delta absolute={row.variacion?.[line.id]?.absoluta} percent={row.variacion?.[line.id]?.porcentaje} unit="moneda" />
                          </td>
                        </>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[13px] text-muted-foreground">
              ¿Quieres ver las cuentas y los apuntes de una partida?{" "}
              <Link href="/resultados" className="underline underline-offset-4">
                Ábrela en Resultados
              </Link>
              .
            </p>
          </section>

          <section aria-labelledby="meses" className="grid gap-4">
            <SectionTitle id="meses" title="Evolución" lead="La misma cuenta de resultados por periodos. Cambia el detalle en el filtro: mes, trimestre o año." />
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
                <caption className="sr-only">Cuenta de pérdidas y ganancias por periodos</caption>
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="sticky left-0 bg-card px-3 py-2 text-left font-medium">
                      Concepto
                    </th>
                    {series.filas.map((entry) => (
                      <th key={entry.periodo ?? "total"} scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                        {entry.periodo ?? "Total"}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {LINES.map((line) => (
                    <tr key={line.id} className={cn("border-b last:border-0", line.strong && "bg-muted/40 font-semibold")}>
                      <th scope="row" className="sticky left-0 bg-inherit px-3 py-1.5 text-left font-normal whitespace-nowrap">
                        {line.label}
                      </th>
                      {series.filas.map((entry) => (
                        <td key={`${line.id}-${entry.periodo ?? "total"}`} className="px-3 py-1.5 text-right whitespace-nowrap">
                          {formatValue(entry.valores[line.id] ?? null, "moneda")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      <AskExpert questions={QUESTIONS} />
      <DataFooter sync={meta.ultima_sincronizacion} reliable={meta.fiable} />
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/informes/perdidas-y-ganancias">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Pérdidas y ganancias" lead="Resumen e informe detallado de la cuenta de resultados, con el análisis de un experto si se lo preguntas al asistente. Las cifras salen del motor; la IA no las calcula." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report search={searchParams} />
      </Suspense>
    </div>
  );
}
