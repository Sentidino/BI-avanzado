"use client";

import { Info, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { EChart, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { Delta } from "@/components/simulador/delta";
import { SimExportButtons } from "@/components/simulador/export-buttons";
import { formatDate, formatEuros, formatEurosCompact, formatMonth, formatMonthShort, formatMonthYearShort } from "@/lib/format";
import { SIM_LABEL } from "@/lib/simulador-export";
import { budgetSheets, FORECAST_COLUMNS, gapText, verdict, type Block, type Variances } from "@/lib/simulador-budget";
import { signedEuros } from "@/lib/simulador-lab";
import { cn } from "@/lib/utils";

/** Se convierte a número solo para dibujar: los importes llegan del motor como texto. */
const n = (value: string) => Number(value);
const goodWhen = (block: Block) => (block.sentido === "mas_es_mejor" ? "up" : "down");

type Props = { planName: string; period: string; variances: Variances };

function Cell({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return <td className={cn("px-3 py-2 text-right tabular", strong && "font-semibold")}>{children}</td>;
}

/** Valoración con icono de la flecha y palabras: el color nunca es lo único que la distingue. */
function Verdict({ block, value }: { block: Block; value: Block["acumulado"] }) {
  return <Delta value={value.desviacion} goodWhen={goodWhen(block)} against="el presupuesto" text={`${gapText(value)} · ${verdict(value)}`} />;
}

function ResultChart({ block }: { block: Block }) {
  const months = block.meses.map((m) => m.mes);
  const budget = block.meses.map((m) => m.presupuesto);
  const real = block.meses.map((m) => m.real);
  const build = ({ theme, fontFamily, width }: ChartContext) => ({
    ...baseOption(theme, fontFamily),
    grid: { left: 8, right: 16, top: 16, bottom: 4, containLabel: true },
    tooltip: {
      ...baseOption(theme, fontFamily).tooltip,
      trigger: "axis",
      formatter: (params: { dataIndex: number }[]) => {
        const i = params[0]?.dataIndex ?? 0;
        return tooltipHtml(theme, formatMonth(months[i] as string), [
          { color: theme.series[0], label: "Real", value: formatEuros(real[i] as string), strong: true },
          { color: theme.neutralFill, label: "Presupuesto", value: formatEuros(budget[i] as string) },
        ]);
      },
    },
    xAxis: { ...categoryAxis(theme), data: months, axisLabel: { ...categoryAxis(theme).axisLabel, formatter: (v: string) => (v.slice(5, 7) === "01" ? formatMonthYearShort(v) : formatMonthShort(v)), interval: width < 560 ? 2 : 0, hideOverlap: true } },
    yAxis: valueAxis(theme, formatEurosCompact),
    series: [
      { id: "presupuesto", name: "Presupuesto", type: "bar", data: budget.map(n), itemStyle: { color: theme.neutralFill, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 18 },
      { id: "real", name: "Real", type: "bar", data: real.map(n), itemStyle: { color: theme.series[0], borderRadius: [4, 4, 0, 0] }, barMaxWidth: 18 },
    ],
  });
  return (
    <ChartCard
      title="Resultado de explotación de cada mes"
      description="Lo presupuestado y lo que ha pasado de verdad, mes a mes, antes de amortizaciones, intereses e impuesto."
      legend={
        <>
          <LegendItem color="var(--chart-1)" label="Real" />
          <LegendItem color="var(--muted-foreground)" label="Presupuesto" />
        </>
      }
      table={{ columns: ["Mes", "Presupuesto", "Real", "Desviación"], rows: block.meses.map((m) => [formatMonth(m.mes), formatEuros(m.presupuesto), formatEuros(m.real), gapText(m)]) }}
    >
      <EChart build={build} deps={[budget, real]} height={300} label="Resultado de explotación de cada mes: presupuesto frente a real" />
    </ChartCard>
  );
}

export function BudgetView({ planName, period, variances }: Props) {
  const [printedOn, setPrintedOn] = useState("");
  // La fecha de impresión se pone al imprimir: en el servidor y al hidratar no hay «hoy» fiable.
  useEffect(() => {
    const stamp = () => setPrintedOn(formatDate(new Date().toISOString().slice(0, 10)));
    window.addEventListener("beforeprint", stamp);
    return () => window.removeEventListener("beforeprint", stamp);
  }, []);
  const upTo = variances.ultimo_mes_cerrado ? formatMonthYearShort(variances.ultimo_mes_cerrado) : null;
  const result = variances.bloques.find((b) => b.clave === "ebitda");
  const prevision = variances.prevision_actualizada;

  return (
    <div className="grid min-w-0 gap-6">
      <div className="hidden print:grid print:gap-1">
        <p className="text-lg font-bold">{SIM_LABEL}</p>
        <p className="text-sm">
          {planName} · {period} · presupuesto frente a real hasta {upTo ?? "—"}
          {printedOn ? ` · impreso el ${printedOn}` : ""}
        </p>
      </div>
      <p aria-hidden className="fixed inset-x-0 bottom-0 hidden text-center text-[10px] font-semibold tracking-wide text-neutral-600 print:block">
        {SIM_LABEL}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {variances.sin_datos ? "Todavía no hay meses cerrados que comparar." : `Los ${variances.meses_cerrados} primeros meses de ${variances.meses_totales}, hasta ${upTo}, con lo que ha pasado de verdad en ${variances.empresa.nombre ?? "la empresa"}.`}
        </p>
        {variances.sin_datos ? null : <SimExportButtons planName={planName} period={period} kind="presupuesto" getSheets={() => budgetSheets(variances)} />}
      </div>

      {variances.sin_datos ? (
        <p role="status" className="flex items-start gap-2 rounded-xl border bg-card p-5 text-sm">
          <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {variances.motivo}
        </p>
      ) : (
        <>
          <ul aria-label="Resultado acumulado frente al presupuesto" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {variances.bloques.map((b) => (
              <li key={b.clave} className="grid content-start gap-1 rounded-xl border bg-card p-4">
                <h3 className="text-[13px] font-medium text-muted-foreground">{b.etiqueta}</h3>
                <p className="text-2xl font-semibold tracking-[-0.02em] tabular">{formatEuros(b.acumulado.real)}</p>
                <Verdict block={b} value={b.acumulado} />
                <span className="text-xs text-muted-foreground">Presupuesto: {formatEuros(b.acumulado.presupuesto)}</span>
              </li>
            ))}
          </ul>

          <section aria-labelledby="pocas-palabras" className="grid gap-2 rounded-xl border bg-card p-5">
            <h2 id="pocas-palabras" className="text-base font-semibold tracking-tight">
              En pocas palabras
            </h2>
            <ul className="grid gap-1.5 text-sm">
              {variances.frases.map((sentence) => (
                <li key={sentence}>{sentence}</li>
              ))}
            </ul>
            {variances.avisos.map((warning) => (
              <p key={warning} className="flex items-start gap-2 text-[13px] text-muted-foreground">
                <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {warning}
              </p>
            ))}
          </section>

          {result ? <ResultChart block={result} /> : null}

          <section aria-labelledby="por-bloque" className="grid min-w-0 gap-3">
            <h2 id="por-bloque" className="text-base font-semibold tracking-tight">
              Cada bloque, mes a mes
            </h2>
            {variances.bloques.map((b) => (
              <div key={b.clave} className="relative overflow-x-auto rounded-xl border bg-card">
                <table className="w-full min-w-[34rem] border-collapse text-sm">
                  <caption className="px-3 py-2 text-left text-sm font-semibold">{b.etiqueta}</caption>
                  <thead>
                    <tr className="border-y bg-muted/40 text-right">
                      <th scope="col" className="px-3 py-2 text-left font-medium">
                        Mes
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Presupuesto
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Real
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">
                        Desviación
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.meses.map((m) => (
                      <tr key={m.mes} className="border-b last:border-b-0">
                        <th scope="row" className="px-3 py-2 text-left font-normal">
                          {formatMonthYearShort(m.mes)}
                        </th>
                        <Cell>{formatEuros(m.presupuesto)}</Cell>
                        <Cell>{formatEuros(m.real)}</Cell>
                        <Cell>
                          <Verdict block={b} value={m} />
                        </Cell>
                      </tr>
                    ))}
                    <tr className="border-t bg-muted/30">
                      <th scope="row" className="px-3 py-2 text-left font-semibold">
                        Acumulado
                      </th>
                      <Cell strong>{formatEuros(b.acumulado.presupuesto)}</Cell>
                      <Cell strong>{formatEuros(b.acumulado.real)}</Cell>
                      <Cell strong>
                        <Verdict block={b} value={b.acumulado} />
                      </Cell>
                    </tr>
                  </tbody>
                </table>
              </div>
            ))}
          </section>

          {prevision ? (
            <section aria-labelledby="prevision" className="grid min-w-0 gap-3">
              <div>
                <h2 id="prevision" className="text-base font-semibold tracking-tight">
                  Previsión actualizada
                </h2>
                <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">{prevision.nota}</p>
              </div>
              <ul aria-label="Totales de la previsión actualizada" className="grid gap-3 sm:grid-cols-3">
                {(["presupuesto", "prevision", "diferencia"] as const).map((key) => (
                  <li key={key} className="grid gap-1 rounded-xl border bg-card p-4">
                    <h3 className="text-[13px] font-medium text-muted-foreground">{key === "presupuesto" ? "Resultado de explotación presupuestado" : key === "prevision" ? "Resultado de explotación previsto" : "Diferencia"}</h3>
                    <p className="text-2xl font-semibold tracking-[-0.02em] tabular">{key === "diferencia" ? signedEuros(prevision.totales.diferencia.ebitda) : formatEuros(prevision.totales[key].ebitda)}</p>
                  </li>
                ))}
              </ul>
              <div className="relative overflow-x-auto rounded-xl border bg-card">
                <table className="w-full min-w-[44rem] border-collapse text-sm">
                  <caption className="sr-only">Previsión actualizada mes a mes: real hasta el último cierre y presupuesto después</caption>
                  <thead>
                    <tr className="border-b bg-muted/40 text-right">
                      <th scope="col" className="px-3 py-2 text-left font-medium">
                        Mes
                      </th>
                      <th scope="col" className="px-3 py-2 text-left font-medium">
                        Origen
                      </th>
                      {FORECAST_COLUMNS.map((c) => (
                        <th key={c.key} scope="col" className="px-3 py-2 font-medium">
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {prevision.meses.map((m) => (
                      <tr key={m.mes} className={cn("border-b", m.origen === "presupuesto" && "text-muted-foreground")}>
                        <th scope="row" className="px-3 py-2 text-left font-normal">
                          {formatMonthYearShort(m.mes)}
                        </th>
                        <td className="px-3 py-2">{m.origen === "real" ? "Real" : "Presupuesto"}</td>
                        {FORECAST_COLUMNS.map((c) => (
                          <Cell key={c.key}>{formatEuros(m[c.key])}</Cell>
                        ))}
                      </tr>
                    ))}
                    {(["presupuesto", "prevision", "diferencia"] as const).map((key) => (
                      <tr key={key} className="border-t bg-muted/30 font-semibold">
                        <th scope="row" colSpan={2} className="px-3 py-2 text-left">
                          {key === "presupuesto" ? "Total del presupuesto" : key === "prevision" ? "Total de la previsión" : "Diferencia"}
                        </th>
                        {FORECAST_COLUMNS.map((c) => (
                          <Cell key={c.key} strong>
                            {key === "diferencia" ? signedEuros(prevision.totales.diferencia[c.key]) : formatEuros(prevision.totales[key][c.key])}
                          </Cell>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <p className="max-w-[80ch] text-xs text-muted-foreground">
            {variances.no_se_compara} Simulación con tus datos: no es una previsión ni un consejo fiscal.
          </p>
        </>
      )}
    </div>
  );
}
