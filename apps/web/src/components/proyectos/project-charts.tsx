"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { EChart, useChartTheme, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { formatEurosCompact, formatEurosExact, formatMonthShort, formatPercent } from "@/lib/format";
import { marginBridge, type ProgressMeasure } from "@/lib/project-view";
import { cn } from "@/lib/utils";

const monthLabel = (month: string) => formatMonthShort(`${month}-01`);
const euros = (value: string | null) => (value === null ? null : formatEurosExact(value));
const percent = (value: string | null) => (value === null ? null : formatPercent(value));

/** Leyenda que se puede pulsar: oculta o muestra una serie sin salir de la gráfica. */
function ToggleLegend({ items, hidden, onToggle }: { items: { name: string; color: string; line?: boolean; dashed?: boolean }[]; hidden: string[]; onToggle: (name: string) => void }) {
  return (
    <>
      {items.map((item) => {
        const off = hidden.includes(item.name);
        return (
          <button key={item.name} type="button" aria-pressed={!off} onClick={() => onToggle(item.name)} title={off ? "Mostrar esta serie" : "Ocultar esta serie"} className={cn("rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50", off && "opacity-45")}>
            <span className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
              <span aria-hidden className={cn("inline-block w-4", item.line ? "h-0.5" : "h-3 rounded-[3px]")} style={{ background: item.dashed ? `repeating-linear-gradient(90deg, ${item.color} 0 4px, transparent 4px 7px)` : item.color }} />
              <span className={cn(off && "line-through")}>{item.name}</span>
            </span>
          </button>
        );
      })}
    </>
  );
}

function useHidden() {
  const [hidden, setHidden] = useState<string[]>([]);
  const toggle = (name: string) => setHidden((current) => (current.includes(name) ? current.filter((item) => item !== name) : [...current, name]));
  return { hidden, toggle };
}

/* ───────────────────────── Cartera ───────────────────────── */

export type PortfolioRow = {
  id: string;
  nombre: string;
  cliente: string | null;
  ingresos: string;
  personal: string;
  compras: string;
  otros: string;
  sinClasificar: string;
  margen: string | null;
  margenPct: string | null;
};

/**
 * Lo que ha ingresado cada proyecto frente a lo que le ha costado, por tipo de coste y en el mismo
 * eje: la distancia entre las barras es el margen. Un clic lleva a la ficha del proyecto.
 */
export function PortfolioEconomyChart({ rows }: { rows: PortfolioRow[] }) {
  const router = useRouter();
  const theme = useChartTheme();
  const { hidden, toggle } = useHidden();
  const names = { income: "Ingresos", staff: "Personal y horas", purchases: "Compras y subcontratas", other: "Otros gastos y sin clasificar" };
  const build = ({ theme: t, fontFamily, width }: ChartContext) => ({
    ...baseOption(t, fontFamily),
    legend: { show: false },
    grid: { left: 8, right: 24, top: 4, bottom: 0, containLabel: true },
    tooltip: {
      ...baseOption(t, fontFamily).tooltip,
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const row = rows[params[0]?.dataIndex ?? -1];
        if (!row) return "";
        const cost = Number(row.personal) + Number(row.compras) + Number(row.otros) + Number(row.sinClasificar);
        return tooltipHtml(
          t,
          row.nombre,
          [
            { label: "Cliente", value: row.cliente ?? "Sin cliente" },
            { color: t.series[0], label: names.income, value: formatEurosExact(row.ingresos), strong: true },
            { color: t.series[1], label: "Costes", value: formatEurosExact(cost), strong: true },
            { label: "  Personal y horas", value: formatEurosExact(row.personal) },
            { label: "  Compras y subcontratas", value: formatEurosExact(row.compras) },
            { label: "  Otros gastos", value: formatEurosExact(row.otros) },
            ...(Number(row.sinClasificar) !== 0 ? [{ label: "  Sin cuenta contable", value: formatEurosExact(row.sinClasificar) }] : []),
            { label: "Margen", value: row.margen === null ? "No evaluable" : `${formatEurosExact(row.margen)}${row.margenPct === null ? "" : ` (${formatPercent(row.margenPct)})`}`, strong: true },
          ],
          "Clic para abrir la ficha del proyecto.",
        );
      },
    },
    xAxis: { ...valueAxis(t, formatEurosCompact), splitNumber: 4 },
    yAxis: { ...categoryAxis(t), inverse: true, data: rows.map((row) => row.nombre), axisLine: { show: false }, axisLabel: { color: t.inkSecondary, fontSize: 12.5, width: width < 560 ? 110 : 190, overflow: "truncate", margin: 10 } },
    series: [
      { name: names.income, type: "bar", barMaxWidth: 14, itemStyle: { color: t.series[0], borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.ingresos)) },
      { name: names.staff, type: "bar", stack: "coste", barMaxWidth: 14, barGap: "20%", itemStyle: { color: t.series[1], borderColor: t.surface, borderWidth: 1 }, data: rows.map((row) => Number(row.personal)) },
      { name: names.purchases, type: "bar", stack: "coste", barMaxWidth: 14, itemStyle: { color: t.series[2], borderColor: t.surface, borderWidth: 1 }, data: rows.map((row) => Number(row.compras)) },
      { name: names.other, type: "bar", stack: "coste", barMaxWidth: 14, itemStyle: { color: t.neutralFill, borderColor: t.surface, borderWidth: 1, borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.otros) + Number(row.sinClasificar)) },
    ],
  });
  const title = "Ingresos frente a costes de cada proyecto";
  return (
    <ChartCard
      title={title}
      description="Lo que ha facturado cada proyecto y lo que ha costado, por tipo de coste: la distancia entre las barras es el margen real. Las cifras son los apuntes analíticos de Odoo. Pulsa una barra para abrir el proyecto; pulsa la leyenda para ocultar un tipo."
      legend={<ToggleLegend hidden={hidden} onToggle={toggle} items={[{ name: names.income, color: theme.series[0] }, { name: names.staff, color: theme.series[1] }, { name: names.purchases, color: theme.series[2] }, { name: names.other, color: theme.neutralFill }]} />}
      table={{
        columns: ["Proyecto", "Cliente", "Ingresos", "Personal", "Compras", "Otros", "Margen", "Margen %"],
        rows: rows.map((row) => [row.nombre, row.cliente, formatEurosExact(row.ingresos), formatEurosExact(row.personal), formatEurosExact(row.compras), formatEurosExact(Number(row.otros) + Number(row.sinClasificar)), euros(row.margen), percent(row.margenPct)]),
        links: rows.map((row) => `/proyectos/${row.id}`),
      }}
    >
      <EChart build={build} deps={rows} hidden={hidden} height={Math.max(160, rows.length * 50 + 28)} label={title} onSelect={(index) => { const row = rows[index]; if (row) router.push(`/proyectos/${row.id}`); }} />
    </ChartCard>
  );
}

/** Margen real de cada proyecto frente al mínimo que fijó la gerencia: se ve cuáles se quedan cortos. */
export function PortfolioMarginChart({ rows, floor }: { rows: PortfolioRow[]; floor: string }) {
  const router = useRouter();
  const theme = useChartTheme();
  const measured = rows.filter((row) => row.margenPct !== null).sort((a, b) => Number(b.margenPct) - Number(a.margenPct));
  const build = ({ theme: t, fontFamily, width }: ChartContext) => ({
    ...baseOption(t, fontFamily),
    grid: { left: 8, right: 56, top: 8, bottom: 0, containLabel: true },
    tooltip: {
      ...baseOption(t, fontFamily).tooltip,
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const row = measured[params[0]?.dataIndex ?? -1];
        if (!row || row.margenPct === null) return "";
        const low = Number(row.margenPct) < Number(floor);
        return tooltipHtml(t, row.nombre, [{ label: "Margen real", value: formatPercent(row.margenPct), strong: true }, { label: "Margen mínimo", value: formatPercent(floor) }, { label: "Estado", value: low ? "Por debajo del mínimo" : "Por encima del mínimo" }, { label: "Margen en euros", value: row.margen === null ? "—" : formatEurosExact(row.margen) }], "Clic para abrir la ficha del proyecto.");
      },
    },
    xAxis: { ...valueAxis(t, (value: number) => `${value} %`), splitNumber: 4 },
    yAxis: { ...categoryAxis(t), inverse: true, data: measured.map((row) => row.nombre), axisLine: { show: false }, axisLabel: { color: t.inkSecondary, fontSize: 12.5, width: width < 560 ? 110 : 190, overflow: "truncate", margin: 10 } },
    series: [
      {
        name: "Margen real",
        type: "bar",
        barMaxWidth: 16,
        label: { show: true, position: "right", color: t.inkSecondary, fontSize: 12, formatter: (p: { dataIndex: number }) => formatPercent(measured[p.dataIndex]?.margenPct ?? 0) },
        data: measured.map((row) => ({ value: Number(row.margenPct), itemStyle: { color: Number(row.margenPct) < Number(floor) ? t.negative : t.series[0], borderRadius: Number(row.margenPct) < 0 ? [4, 0, 0, 4] : [0, 4, 4, 0] } })),
        markLine: { silent: true, symbol: "none", lineStyle: { color: t.ink, type: "dashed", width: 1.5 }, label: { formatter: `Mínimo ${formatPercent(floor)}`, color: t.inkSecondary, fontSize: 12 }, data: [{ xAxis: Number(floor) }] },
      },
    ],
  });
  if (measured.length === 0) return null;
  const title = "Margen real frente al mínimo";
  return (
    <ChartCard
      title={title}
      description="Margen real de cada proyecto sobre lo facturado. En rojo, los que están por debajo del mínimo; la línea discontinua es ese mínimo."
      legend={
        <>
          <LegendItem color={theme.series[0]} label="Por encima del mínimo" />
          <LegendItem color={theme.negative} label="Por debajo del mínimo" />
          <LegendItem color={theme.ink} label="Margen mínimo" line />
        </>
      }
      table={{ columns: ["Proyecto", "Margen %", "Mínimo", "Estado"], rows: measured.map((row) => [row.nombre, percent(row.margenPct), formatPercent(floor), Number(row.margenPct) < Number(floor) ? "Por debajo del mínimo" : "Por encima del mínimo"]), links: measured.map((row) => `/proyectos/${row.id}`) }}
    >
      <EChart build={build} deps={[measured, floor]} height={Math.max(140, measured.length * 40 + 28)} label={title} onSelect={(index) => { const row = measured[index]; if (row) router.push(`/proyectos/${row.id}`); }} />
    </ChartCard>
  );
}

/* ───────────────────────── Ficha ───────────────────────── */

export type CurvePoint = { mes: string; costePrevisto: string | null; ingresoPrevisto: string | null; costeReal: string | null; ingresoReal: string | null };

/** Curva S: previsto (discontinuo) y real (continuo), acumulados mes a mes, con el mes en curso marcado. */
export function SCurveChart({ points, currentMonth }: { points: CurvePoint[]; currentMonth: string }) {
  const theme = useChartTheme();
  const { hidden, toggle } = useHidden();
  const months = points.map((point) => point.mes);
  const today = months.indexOf(currentMonth);
  const num = (value: string | null) => (value === null ? null : Number(value));
  const names = { planCost: "Coste previsto", cost: "Coste real", planIncome: "Ingreso previsto", income: "Ingreso real" };
  const build = ({ theme: t, fontFamily }: ChartContext) => {
    const line = (name: string, key: keyof CurvePoint, color: string, dashed: boolean) => ({
      name,
      type: "line" as const,
      smooth: false,
      showSymbol: false,
      symbolSize: 8,
      connectNulls: false,
      lineStyle: { color, width: 2, type: dashed ? ("dashed" as const) : ("solid" as const) },
      itemStyle: { color, borderColor: t.surface, borderWidth: 2 },
      emphasis: { focus: "series" as const },
      data: points.map((point) => num(point[key])),
      ...(name === names.income && today >= 0 ? { markLine: { silent: true, symbol: "none", lineStyle: { color: t.inkMuted, type: "dotted" as const }, label: { formatter: "Hoy", color: t.inkSecondary, fontSize: 12 }, data: [{ xAxis: today }] } } : {}),
    });
    return {
      ...baseOption(t, fontFamily),
      legend: { show: false },
    grid: { left: 8, right: 24, top: 16, bottom: points.length > 14 ? 40 : 4, containLabel: true },
      tooltip: {
        ...baseOption(t, fontFamily).tooltip,
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: t.axis } },
        formatter: (params: { dataIndex: number }[]) => {
          const point = points[params[0]?.dataIndex ?? -1];
          if (!point) return "";
          const late = point.costeReal !== null && point.costePrevisto !== null ? Number(point.costeReal) - Number(point.costePrevisto) : null;
          return tooltipHtml(t, monthLabel(point.mes), [
            { color: t.series[1], label: names.cost, value: euros(point.costeReal) ?? "Aún no", strong: true },
            { color: t.series[1], label: names.planCost, value: euros(point.costePrevisto) ?? "Sin presupuesto", dashed: true },
            ...(late === null ? [] : [{ label: "  Coste real − previsto", value: formatEurosExact(late) }]),
            { color: t.series[0], label: names.income, value: euros(point.ingresoReal) ?? "Aún no", strong: true },
            { color: t.series[0], label: names.planIncome, value: euros(point.ingresoPrevisto) ?? "Sin presupuesto", dashed: true },
          ]);
        },
      },
      xAxis: { ...categoryAxis(t), boundaryGap: false, data: months.map(monthLabel) },
      yAxis: valueAxis(t, formatEurosCompact),
      ...(points.length > 14 ? { dataZoom: [{ type: "inside" }, { type: "slider", height: 18, bottom: 4 }] } : {}),
      series: [line(names.planCost, "costePrevisto", t.series[1], true), line(names.cost, "costeReal", t.series[1], false), line(names.planIncome, "ingresoPrevisto", t.series[0], true), line(names.income, "ingresoReal", t.series[0], false)],
    };
  };
  const title = "Curva S: previsto frente a real";
  return (
    <ChartCard
      title={title}
      description="Coste e ingreso acumulados mes a mes. El previsto reparte el presupuesto de forma lineal entre el inicio y el fin; el real sale de los apuntes analíticos de Odoo y se corta en el mes en curso. Si la línea real de coste va por encima de la prevista, el proyecto gasta más rápido de lo planificado."
      legend={<ToggleLegend hidden={hidden} onToggle={toggle} items={[{ name: names.income, color: theme.series[0], line: true }, { name: names.planIncome, color: theme.series[0], line: true, dashed: true }, { name: names.cost, color: theme.series[1], line: true }, { name: names.planCost, color: theme.series[1], line: true, dashed: true }]} />}
      table={{ columns: ["Mes", names.planCost, names.cost, names.planIncome, names.income], rows: points.map((point) => [monthLabel(point.mes), euros(point.costePrevisto), euros(point.costeReal), euros(point.ingresoPrevisto), euros(point.ingresoReal)]) }}
    >
      <EChart build={build} deps={points} hidden={hidden} height={340} label={title} />
    </ChartCard>
  );
}

export type MonthPoint = { mes: string; ingresos: string; costes: string; margenAcumulado: string };

/** Lo que entra y lo que sale cada mes, y cómo va el margen acumulado (línea sobre el mismo eje en euros). */
export function MonthlyChart({ points }: { points: MonthPoint[] }) {
  const theme = useChartTheme();
  const { hidden, toggle } = useHidden();
  const names = { income: "Ingresos del mes", cost: "Costes del mes", margin: "Margen acumulado" };
  const build = ({ theme: t, fontFamily }: ChartContext) => ({
    ...baseOption(t, fontFamily),
    legend: { show: false },
    grid: { left: 8, right: 24, top: 8, bottom: points.length > 14 ? 40 : 4, containLabel: true },
    tooltip: {
      ...baseOption(t, fontFamily).tooltip,
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const point = points[params[0]?.dataIndex ?? -1];
        if (!point) return "";
        return tooltipHtml(t, monthLabel(point.mes), [{ color: t.series[0], label: names.income, value: formatEurosExact(point.ingresos), strong: true }, { color: t.series[1], label: names.cost, value: formatEurosExact(point.costes), strong: true }, { color: t.total, label: names.margin, value: formatEurosExact(point.margenAcumulado) }]);
      },
    },
    xAxis: { ...categoryAxis(t), data: points.map((point) => monthLabel(point.mes)) },
    yAxis: valueAxis(t, formatEurosCompact),
    ...(points.length > 14 ? { dataZoom: [{ type: "inside" }, { type: "slider", height: 18, bottom: 4 }] } : {}),
    series: [
      { name: names.income, type: "bar", barMaxWidth: 22, itemStyle: { color: t.series[0], borderRadius: [4, 4, 0, 0] }, data: points.map((point) => Number(point.ingresos)) },
      { name: names.cost, type: "bar", barMaxWidth: 22, itemStyle: { color: t.series[1], borderRadius: [4, 4, 0, 0] }, data: points.map((point) => Number(point.costes)) },
      { name: names.margin, type: "line", showSymbol: points.length < 18, symbolSize: 8, lineStyle: { color: t.total, width: 2 }, itemStyle: { color: t.total, borderColor: t.surface, borderWidth: 2 }, data: points.map((point) => Number(point.margenAcumulado)) },
    ],
  });
  const title = "Ingresos y costes mes a mes";
  return (
    <ChartCard
      title={title}
      description="Lo que ha entrado y lo que ha salido cada mes, con el margen acumulado. Un mes con costes y sin ingresos es trabajo hecho pendiente de facturar."
      legend={<ToggleLegend hidden={hidden} onToggle={toggle} items={[{ name: names.income, color: theme.series[0] }, { name: names.cost, color: theme.series[1] }, { name: names.margin, color: theme.total, line: true }]} />}
      table={{ columns: ["Mes", "Ingresos", "Costes", "Margen acumulado"], rows: points.map((point) => [monthLabel(point.mes), formatEurosExact(point.ingresos), formatEurosExact(point.costes), formatEurosExact(point.margenAcumulado)]) }}
    >
      <EChart build={build} deps={points} hidden={hidden} height={320} label={title} />
    </ChartCard>
  );
}

export type DeviationRow = { nombre: string; presupuesto: string; ganado: string; real: string; desviacion: string };

/**
 * Por tipo de coste: lo presupuestado, lo que debería haber costado el trabajo hecho (valor ganado)
 * y lo gastado de verdad. Las desviaciones por tipo suman exactamente la desviación total.
 */
export function DeviationChart({ rows }: { rows: DeviationRow[] }) {
  const theme = useChartTheme();
  const names = { budget: "Presupuesto", earned: "Debería llevar (valor ganado)", real: "Gastado" };
  const build = ({ theme: t, fontFamily }: ChartContext) => ({
    ...baseOption(t, fontFamily),
    grid: { left: 8, right: 24, top: 4, bottom: 0, containLabel: true },
    tooltip: {
      ...baseOption(t, fontFamily).tooltip,
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const row = rows[params[0]?.dataIndex ?? -1];
        if (!row) return "";
        const over = Number(row.desviacion) < 0;
        return tooltipHtml(t, row.nombre, [{ color: t.neutralFill, label: names.budget, value: formatEurosExact(row.presupuesto) }, { color: t.series[0], label: names.earned, value: formatEurosExact(row.ganado) }, { color: t.series[1], label: names.real, value: formatEurosExact(row.real), strong: true }, { label: over ? "Sobrecoste frente al trabajo hecho" : "Ahorro frente al trabajo hecho", value: formatEurosExact(Math.abs(Number(row.desviacion))), strong: true }]);
      },
    },
    xAxis: { ...valueAxis(t, formatEurosCompact), splitNumber: 4 },
    yAxis: { ...categoryAxis(t), inverse: true, data: rows.map((row) => row.nombre), axisLine: { show: false }, axisLabel: { color: t.inkSecondary, fontSize: 12.5, margin: 10 } },
    series: [
      { name: names.budget, type: "bar", barMaxWidth: 12, itemStyle: { color: t.neutralFill, borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.presupuesto)) },
      { name: names.earned, type: "bar", barMaxWidth: 12, itemStyle: { color: t.series[0], borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.ganado)) },
      { name: names.real, type: "bar", barMaxWidth: 12, itemStyle: { color: t.series[1], borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.real)) },
    ],
  });
  const title = "Desviación por tipo de coste";
  return (
    <ChartCard
      title={title}
      description="Para cada tipo de coste: lo presupuestado, lo que debería llevar gastado según el avance y lo gastado de verdad. Si la barra naranja supera a la azul, esa partida explica el sobrecoste."
      legend={
        <>
          <LegendItem color={theme.neutralFill} label={names.budget} />
          <LegendItem color={theme.series[0]} label={names.earned} />
          <LegendItem color={theme.series[1]} label={names.real} />
        </>
      }
      table={{ columns: ["Tipo de coste", names.budget, names.earned, names.real, "Desviación"], rows: rows.map((row) => [row.nombre, formatEurosExact(row.presupuesto), formatEurosExact(row.ganado), formatEurosExact(row.real), formatEurosExact(row.desviacion)]) }}
    >
      <EChart build={build} deps={rows} height={Math.max(180, rows.length * 70 + 28)} label={title} />
    </ChartCard>
  );
}

/** Cómo cambia el margen: lo presupuestado, lo que llevas hoy y a dónde va si el ritmo no cambia. */
export function MarginBridgeChart({ margin }: { margin: { teorico: string | null; real_hoy: string | null; previsto_al_cierre: string | null } }) {
  const steps = marginBridge(margin);
  const build = ({ theme: t, fontFamily }: ChartContext) => {
    const color = { teorico: t.total, real: t.series[0], previsto: t.series[2] };
    return {
      ...baseOption(t, fontFamily),
      grid: { left: 8, right: 16, top: 28, bottom: 0, containLabel: true },
      tooltip: { ...baseOption(t, fontFamily).tooltip, trigger: "axis", axisPointer: { type: "shadow" }, formatter: (params: { dataIndex: number }[]) => { const step = steps[params[0]?.dataIndex ?? -1]; return step ? tooltipHtml(t, step.label, [{ label: "Margen", value: formatEurosExact(step.value), strong: true }]) : ""; } },
      xAxis: { ...categoryAxis(t), data: steps.map((step) => step.label) },
      yAxis: valueAxis(t, formatEurosCompact),
      series: [{ type: "bar", barMaxWidth: 56, label: { show: true, position: "top", color: t.ink, fontSize: 12.5, fontWeight: 600, formatter: (p: { dataIndex: number }) => formatEurosCompact(steps[p.dataIndex]?.value ?? 0) }, data: steps.map((step) => ({ value: step.value, itemStyle: { color: color[step.kind], borderRadius: step.value < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0] } })) }],
    };
  };
  if (steps.length < 2) return null;
  const title = "Margen: teórico, real y previsto";
  return (
    <ChartCard title={title} description="El margen que prometía el presupuesto, el que llevas hoy y el que saldría al cierre si el resto del proyecto cuesta lo mismo por unidad de avance que hasta ahora." table={{ columns: ["Margen", "Importe"], rows: steps.map((step) => [step.label, formatEurosExact(step.value)]) }}>
      <EChart build={build} deps={steps} height={280} label={title} />
    </ChartCard>
  );
}

/**
 * Las medidas de avance frente a lo gastado y al calendario. Si el presupuesto gastado supera al
 * avance, se paga más de lo que se avanza; si el calendario supera al avance, va con retraso.
 */
export function ProgressChart({ measures, expected, spent }: { measures: ProgressMeasure[]; expected: string | null; spent: string | null }) {
  const theme = useChartTheme();
  const rows = [...measures.map((measure) => ({ name: measure.label + (measure.reference ? " (referencia)" : ""), value: measure.value, kind: measure.reference ? "ref" : "med" })), ...(spent === null ? [] : [{ name: "Presupuesto de costes gastado", value: Number(spent), kind: "gasto" }])];
  const build = ({ theme: t, fontFamily }: ChartContext) => ({
    ...baseOption(t, fontFamily),
    grid: { left: 8, right: 56, top: 20, bottom: 0, containLabel: true },
    tooltip: { ...baseOption(t, fontFamily).tooltip, trigger: "axis", axisPointer: { type: "shadow" }, formatter: (params: { dataIndex: number }[]) => { const row = rows[params[0]?.dataIndex ?? -1]; return row ? tooltipHtml(t, row.name, [{ label: "Valor", value: formatPercent(row.value), strong: true }, ...(expected === null ? [] : [{ label: "Esperado por calendario", value: formatPercent(expected) }])]) : ""; } },
    xAxis: { ...valueAxis(t, (value: number) => `${value} %`), min: 0, max: Math.max(100, ...rows.map((row) => Math.ceil(row.value / 10) * 10)), splitNumber: 5 },
    yAxis: { ...categoryAxis(t), inverse: true, data: rows.map((row) => row.name), axisLine: { show: false }, axisLabel: { color: t.inkSecondary, fontSize: 12.5, margin: 10, width: 170, overflow: "truncate" } },
    series: [
      {
        type: "bar",
        barMaxWidth: 16,
        label: { show: true, position: "right", color: t.inkSecondary, fontSize: 12, formatter: (p: { dataIndex: number }) => formatPercent(rows[p.dataIndex]?.value ?? 0) },
        data: rows.map((row) => ({ value: row.value, itemStyle: { color: row.kind === "gasto" ? t.series[1] : row.kind === "ref" ? t.series[0] : t.ramp[0], borderRadius: [0, 4, 4, 0] } })),
        ...(expected === null ? {} : { markLine: { silent: true, symbol: "none", lineStyle: { color: t.ink, type: "dashed", width: 1.5 }, label: { formatter: `Calendario ${formatPercent(expected)}`, color: t.inkSecondary, fontSize: 12 }, data: [{ xAxis: Number(expected) }] } }),
      },
    ],
  });
  if (rows.length === 0) return null;
  const title = "Avance frente a calendario y gasto";
  return (
    <ChartCard
      title={title}
      description="Cada medida de avance, el porcentaje del presupuesto de costes ya gastado y el avance que tocaría por calendario (línea discontinua). Si las medidas se separan mucho, conviene revisar cuál refleja mejor el estado real."
      legend={
        <>
          <LegendItem color={theme.series[0]} label="Avance de referencia" />
          <LegendItem color={theme.ramp[0]} label="Otras medidas de avance" />
          {spent === null ? null : <LegendItem color={theme.series[1]} label="Presupuesto gastado" />}
          {expected === null ? null : <LegendItem color={theme.ink} label="Avance esperado por calendario" line />}
        </>
      }
      table={{ columns: ["Medida", "Porcentaje"], rows: [...rows.map((row) => [row.name, formatPercent(row.value)]), ...(expected === null ? [] : [["Avance esperado por calendario", formatPercent(expected)]])] }}
    >
      <EChart build={build} deps={[rows, expected]} height={Math.max(180, rows.length * 56 + 40)} label={title} />
    </ChartCard>
  );
}

export type CompanyRow = { empresa: string; ingresos: string; costes: string; margen: string | null; margenPct: string | null };

/** Cuando el proyecto se factura y se gasta en varias empresas del grupo: qué pone cada una. */
export function CompanyChart({ rows }: { rows: CompanyRow[] }) {
  const theme = useChartTheme();
  const build = ({ theme: t, fontFamily }: ChartContext) => ({
    ...baseOption(t, fontFamily),
    grid: { left: 8, right: 24, top: 4, bottom: 0, containLabel: true },
    tooltip: { ...baseOption(t, fontFamily).tooltip, trigger: "axis", axisPointer: { type: "shadow" }, formatter: (params: { dataIndex: number }[]) => { const row = rows[params[0]?.dataIndex ?? -1]; return row ? tooltipHtml(t, row.empresa, [{ color: t.series[0], label: "Ingresos", value: formatEurosExact(row.ingresos), strong: true }, { color: t.series[1], label: "Costes", value: formatEurosExact(row.costes), strong: true }, { label: "Margen", value: row.margen === null ? "No evaluable" : `${formatEurosExact(row.margen)}${row.margenPct === null ? "" : ` (${formatPercent(row.margenPct)})`}` }]) : ""; } },
    xAxis: { ...valueAxis(t, formatEurosCompact), splitNumber: 4 },
    yAxis: { ...categoryAxis(t), inverse: true, data: rows.map((row) => row.empresa), axisLine: { show: false }, axisLabel: { color: t.inkSecondary, fontSize: 12.5, margin: 10, width: 160, overflow: "truncate" } },
    series: [
      { name: "Ingresos", type: "bar", barMaxWidth: 14, itemStyle: { color: t.series[0], borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.ingresos)) },
      { name: "Costes", type: "bar", barMaxWidth: 14, itemStyle: { color: t.series[1], borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.costes)) },
    ],
  });
  if (rows.length < 2) return null;
  const title = "Qué pone cada empresa del grupo";
  return (
    <ChartCard
      title={title}
      description="El proyecto tiene apuntes en varias empresas: aquí se ve cuánto factura y cuánto gasta cada una. La cuenta analítica las une."
      legend={
        <>
          <LegendItem color={theme.series[0]} label="Ingresos" />
          <LegendItem color={theme.series[1]} label="Costes" />
        </>
      }
      table={{ columns: ["Empresa", "Ingresos", "Costes", "Margen", "Margen %"], rows: rows.map((row) => [row.empresa, formatEurosExact(row.ingresos), formatEurosExact(row.costes), euros(row.margen), percent(row.margenPct)]) }}
    >
      <EChart build={build} deps={rows} height={Math.max(160, rows.length * 60 + 28)} label={title} />
    </ChartCard>
  );
}
