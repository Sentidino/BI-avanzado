import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AskExpert } from "@/components/bi-plus/ask-expert";
import { ExportButton } from "@/components/dashboard/export-button";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { ReportView } from "@/components/reports/view";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { noteReportView } from "@/lib/audit-view";
import { selectedCompany } from "@/lib/company";
import { attempt } from "@/lib/engine";
import { engineFilters, filterHref, parseFilters } from "@/lib/filters";
import { formatDate, formatEurosExact, formatPercent, formatValue } from "@/lib/format";
import { queryMetrics } from "@/lib/metrics";
import { todayInMadrid } from "@/lib/periods";
import { reportSchema } from "@/lib/reports/schema";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Pérdidas y ganancias" };

const PATH = "/informes/perdidas-y-ganancias";
/**
 * Cuenta de resultados, en el orden del Plan General Contable. `strong`: subtotal. `linea`: la
 * línea de informe a la que se profundiza (los subtotales no tienen cuentas propias).
 */
const LINES: { id: string; label: string; strong?: boolean; linea?: string }[] = [
  { id: "ingresos", label: "Ingresos de explotación", linea: "ingresos" },
  { id: "otros_ingresos", label: "Otros ingresos de explotación", linea: "otros_ingresos" },
  { id: "coste_ventas", label: "Coste de ventas", linea: "coste_ventas" },
  { id: "margen_bruto", label: "Margen bruto", strong: true },
  { id: "gastos_personal", label: "Gastos de personal", linea: "personal" },
  { id: "otros_gastos_explotacion", label: "Otros gastos de explotación", linea: "otros_gastos_explotacion" },
  { id: "ebitda", label: "EBITDA", strong: true },
  { id: "amortizaciones", label: "Amortizaciones y deterioros", linea: "amortizaciones" },
  { id: "resultado_explotacion", label: "Resultado de explotación", strong: true },
  { id: "resultado_financiero", label: "Resultado financiero", linea: "financieros" },
  { id: "otros_resultados", label: "Otros resultados", linea: "otros_resultados" },
  { id: "resultado_antes_impuestos", label: "Resultado antes de impuestos", strong: true },
  { id: "impuesto_beneficios", label: "Impuesto sobre beneficios", linea: "impuestos" },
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

/**
 * Gráficas y profundización: los mismos elementos de configuración que usa Resultados (cascada,
 * evolución, cuentas de una partida y apuntes con enlace a Odoo). No se duplica ningún cálculo.
 */
const REPORT = reportSchema.parse({
  esquema: 1,
  slug: "perdidas-y-ganancias",
  titulo: "Pérdidas y ganancias",
  descripcion: "Resumen e informe detallado de la cuenta de resultados.",
  filtros: { dependencias: { cuenta: "linea" } },
  elementos: [
    {
      id: "cascada",
      tipo: "grafica",
      forma: "cascada",
      pos: { x: 0, y: 0, w: 12, h: 3 },
      titulo: "De los ingresos al resultado",
      descripcion: "Cada barra es una partida de la cuenta de resultados. Un clic en una partida filtra sus cuentas y sus apuntes.",
      salto: "partidas",
    },
    {
      id: "evolucion",
      tipo: "grafica",
      forma: "evolucion",
      pos: { x: 0, y: 3, w: 12, h: 3 },
      ancla: "evolucion",
      titulo: "Evolución de ingresos, EBITDA y resultado",
      descripcion: "Un clic en un punto profundiza en ese periodo: de año a trimestre, de trimestre a mes y de mes a sus apuntes.",
      con_filtro: { filtro: "linea", titulo: "Evolución de {valor}" },
      metricas: ["ingresos", "ebitda", "resultado_neto"],
      aplica: ["cuenta"],
      sigue_partida: true,
      fondo: "detalle",
    },
    {
      id: "cuentas",
      tipo: "grafica",
      forma: "barras",
      pos: { x: 0, y: 6, w: 12, h: 3 },
      ancla: "partidas",
      titulo: "Cuentas de una partida",
      descripcion: "Elige una partida en la tabla del informe detallado o en la cascada para ver sus cuentas.",
      con_filtro: {
        filtro: "linea",
        titulo: "Cuentas de {valor}",
        descripcion: "Las cuentas contables que más pesan. Un clic muestra sus apuntes.",
        vacio: "Esta partida no tiene movimientos en el periodo.",
      },
      metrica_de_partida: true,
      dimension: "cuenta",
      limite: 20,
      requiere: "linea",
      filtra: "cuenta",
      salto: "detalle",
      columna: "Cuenta",
      total: "Sobre estas cuentas",
      vacio: "Ninguna partida seleccionada.",
    },
    {
      id: "apuntes",
      tipo: "tabla",
      fuente: "apuntes",
      pos: { x: 0, y: 9, w: 12, h: 4 },
      ancla: "detalle",
      titulo: "Apuntes que componen estas cifras",
      descripcion: "Todos los apuntes de la cuenta de resultados del periodo. Cada fila enlaza con su asiento en Odoo y la tabla se exporta a Excel.",
      describe_filtros: true,
      aplica: ["linea", "cuenta"],
      lineas: ["ingresos", "otros_ingresos", "coste_ventas", "personal", "otros_gastos_explotacion", "amortizaciones", "financieros", "otros_resultados", "impuestos"],
      archivo: "perdidas-y-ganancias-apuntes",
    },
  ],
});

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
  await noteReportView(user, REPORT.slug, raw);
  const state = parseFilters(raw, todayInMadrid(), await selectedCompany(user.tenantId));
  const base = { metricas: METRICS, periodo: state.range, filtros: engineFilters(state) };
  const loaded = await attempt(Promise.all([queryMetrics(user.tenantId, { ...base, comparacion: state.comparison }), queryMetrics(user.tenantId, { ...base, granularidad: state.grain })]));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={PATH} />;
  const [totals, series] = loaded.data;
  const row = totals.filas[0];
  const meta = totals.metadatos;
  const comparing = meta.comparacion !== null && row?.comparacion !== undefined;
  const periods = [...series.filas].filter((entry) => entry.periodo !== null).sort((a, b) => (a.periodo ?? "").localeCompare(b.periodo ?? ""));
  const file = `perdidas-y-ganancias-${meta.periodo.desde}-${meta.periodo.hasta}`;
  return (
    <ReportView report={REPORT} path={PATH} tenantId={user.tenantId} searchParams={raw} fallbackMeta={{ ultimaSincronizacion: meta.ultima_sincronizacion, fiable: meta.fiable }}>
      {!meta.fiable ? (
        <Alert>
          <AlertTitle>Datos pendientes de revisar</AlertTitle>
          <AlertDescription>Hay cuentas sin línea asignada en el Plan de cuentas o la sincronización no está al día: las cifras pueden estar incompletas.</AlertDescription>
        </Alert>
      ) : null}
      {!row ? null : (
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

          <section aria-labelledby="detalle-pyg" className="grid gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <SectionTitle id="detalle-pyg" title="Informe detallado" lead="Cada línea de la cuenta de resultados con su subtotal. Los gastos se muestran en positivo y los subtotales los calcula el motor. Pulsa una partida para ver sus cuentas y sus apuntes." />
              <ExportButton
                name={file}
                sheet="Pérdidas y ganancias"
                columns={[{ label: "Concepto" }, { label: "Periodo", type: "number" }, ...(comparing ? [{ label: "Comparación", type: "number" as const }, { label: "Variación", type: "number" as const }] : [])]}
                rows={LINES.map((line) => [line.label, row.valores[line.id] ?? null, ...(comparing ? [row.comparacion?.[line.id] ?? null, row.variacion?.[line.id]?.absoluta ?? null] : [])])}
              />
            </div>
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
                    <tr key={line.id} className={cn("border-b last:border-0", line.strong && "bg-muted/40 font-semibold", line.linea && state.cross.linea === line.linea && "bg-primary/5")}>
                      <th scope="row" className="sticky left-0 bg-inherit px-3 py-1.5 text-left font-normal whitespace-nowrap">
                        {line.linea ? (
                          <Link href={filterHref(PATH, state, { cross: { linea: line.linea, cuenta: null }, hash: "partidas" })} title={`Ver las cuentas de ${line.label}`} className="underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                            {line.label}
                          </Link>
                        ) : (
                          line.label
                        )}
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
          </section>

          <section aria-labelledby="meses" className="grid gap-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <SectionTitle id="meses" title="Por periodos" lead="La misma cuenta de resultados por mes, trimestre o año, según el detalle elegido." />
              <ExportButton
                name={`${file}-por-periodos`}
                sheet="Por periodos"
                columns={[{ label: "Concepto" }, ...periods.map((entry) => ({ label: entry.periodo ?? "", type: "number" as const }))]}
                rows={LINES.map((line) => [line.label, ...periods.map((entry) => entry.valores[line.id] ?? null)])}
              />
            </div>
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
                <caption className="sr-only">Cuenta de pérdidas y ganancias por periodos</caption>
                <thead>
                  <tr className="border-b text-muted-foreground">
                    <th scope="col" className="sticky left-0 bg-card px-3 py-2 text-left font-medium">
                      Concepto
                    </th>
                    {periods.map((entry) => (
                      <th key={entry.periodo} scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">
                        {entry.periodo}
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
                      {periods.map((entry) => (
                        <td key={`${line.id}-${entry.periodo}`} className="px-3 py-1.5 text-right whitespace-nowrap">
                          {formatValue(entry.valores[line.id] ?? null, "moneda")}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <AskExpert questions={QUESTIONS} />
        </>
      )}
    </ReportView>
  );
}

export default function Page({ searchParams }: PageProps<"/informes/perdidas-y-ganancias">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Pérdidas y ganancias" lead="Resumen, informe detallado con profundización hasta el apunte, gráficas y análisis de un experto si se lo preguntas al asistente. Las cifras salen del motor; la IA no las calcula. El botón PDF de los filtros guarda la página entera." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Report search={searchParams} />
      </Suspense>
    </div>
  );
}
