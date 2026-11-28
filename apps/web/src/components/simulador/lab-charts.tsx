"use client";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { EChart, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { formatEuros, formatEurosCompact, formatMonth, formatMonthShort, formatMonthYearShort } from "@/lib/format";
import { signedEuros, type Lab } from "@/lib/simulador-lab";

/** Se convierte a número solo para dibujar: los importes llegan del motor como texto. */
const n = (value: string) => Number(value);
const isNarrow = (width: number) => width < 560;
const monthLabel = (month: string, index: number) => (index === 0 || month.slice(5, 7) === "01" ? formatMonthYearShort(month) : formatMonthShort(month));

function monthAxis(theme: ChartContext["theme"], months: string[], width: number) {
  return {
    ...categoryAxis(theme),
    data: months,
    axisLabel: { ...categoryAxis(theme).axisLabel, formatter: (value: string) => monthLabel(value, months.indexOf(value)), interval: isNarrow(width) ? 2 : 0, hideOverlap: true },
  };
}

// ------------------------------------------------------------------------------- caja mes a mes

export function CashChart({ lab }: { lab: Lab }) {
  const months = lab.base.meses;
  const base = lab.base.caja.caja_final;
  const scenario = lab.escenario.caja.caja_final;
  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const crossesZero = Math.min(...base.map(n), ...scenario.map(n)) < 0;
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: 16, top: 16, bottom: 4, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "axis",
        formatter: (params: { dataIndex: number }[]) => {
          const i = params[0]?.dataIndex ?? 0;
          return tooltipHtml(theme, `Caja a fin de ${formatMonth(months[i] as string)}`, [
            { color: theme.series[0], label: "Escenario", value: formatEuros(scenario[i] as string), strong: true },
            { color: theme.inkMuted, label: "Plan", value: formatEuros(base[i] as string), dashed: true },
          ]);
        },
      },
      xAxis: { ...monthAxis(theme, months, width), boundaryGap: false },
      yAxis: { ...valueAxis(theme, formatEurosCompact), scale: true },
      series: [
        {
          id: "plan",
          name: "Plan",
          type: "line",
          data: base.map(n),
          showSymbol: false,
          lineStyle: { color: theme.inkMuted, width: 2, type: "dashed" },
          itemStyle: { color: theme.inkMuted },
          z: 2,
        },
        {
          id: "escenario",
          name: "Escenario",
          type: "line",
          data: scenario.map(n),
          showSymbol: false,
          lineStyle: { color: theme.series[0], width: 3 },
          itemStyle: { color: theme.series[0] },
          z: 3,
          // Siempre declarada, aunque vacía: al actualizar, ECharts conserva lo que no se nombra.
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: theme.negative, width: 1, type: "solid" },
            label: { formatter: "Sin caja", position: "insideEndTop", color: theme.inkSecondary, fontSize: 11.5 },
            data: crossesZero ? [{ yAxis: 0 }] : [],
          },
        },
      ],
    };
  };
  return (
    <ChartCard
      title="Caja mes a mes"
      description="Lo que habría en caja a fin de cada mes. Por debajo de la línea roja se queda sin caja: un déficit que habría que financiar."
      legend={
        <>
          <LegendItem color="var(--chart-1)" label="Escenario" line />
          <LegendItem color="var(--muted-foreground)" label="Plan" line />
        </>
      }
      table={{
        columns: ["Mes", "Plan", "Escenario", "Diferencia"],
        rows: months.map((m, i) => [formatMonth(m), formatEuros(base[i] as string), formatEuros(scenario[i] as string), signedEuros(n(scenario[i] as string) - n(base[i] as string))]),
      }}
    >
      <EChart build={build} deps={[base, scenario]} height={300} label="Caja a fin de cada mes: plan frente a escenario" />
    </ChartCard>
  );
}

// ----------------------------------------------------------------------- resultado mes a mes

export function ResultChart({ lab }: { lab: Lab }) {
  const months = lab.base.meses;
  const base = lab.base.pyg.resultado;
  const scenario = lab.escenario.pyg.resultado;
  const build = ({ theme, fontFamily, width }: ChartContext) => ({
    ...baseOption(theme, fontFamily),
    grid: { left: 8, right: 16, top: 16, bottom: 4, containLabel: true },
    tooltip: {
      ...baseOption(theme, fontFamily).tooltip,
      trigger: "axis",
      formatter: (params: { dataIndex: number }[]) => {
        const i = params[0]?.dataIndex ?? 0;
        return tooltipHtml(theme, `Resultado de ${formatMonth(months[i] as string)}`, [
          { color: theme.series[0], label: "Escenario", value: formatEuros(scenario[i] as string), strong: true },
          { color: theme.neutralFill, label: "Plan", value: formatEuros(base[i] as string) },
        ]);
      },
    },
    xAxis: monthAxis(theme, months, width),
    yAxis: valueAxis(theme, formatEurosCompact),
    series: [
      { id: "plan", name: "Plan", type: "bar", data: base.map(n), itemStyle: { color: theme.neutralFill, borderRadius: [4, 4, 0, 0] }, barMaxWidth: 18 },
      { id: "escenario", name: "Escenario", type: "bar", data: scenario.map(n), itemStyle: { color: theme.series[0], borderRadius: [4, 4, 0, 0] }, barMaxWidth: 18 },
    ],
  });
  return (
    <ChartCard
      title="Resultado de cada mes"
      description="Lo que gana o pierde la empresa cada mes, después de costes, personal, gastos e impuesto."
      legend={
        <>
          <LegendItem color="var(--chart-1)" label="Escenario" />
          <LegendItem color="var(--muted)" label="Plan" />
        </>
      }
      table={{
        columns: ["Mes", "Plan", "Escenario", "Diferencia"],
        rows: months.map((m, i) => [formatMonth(m), formatEuros(base[i] as string), formatEuros(scenario[i] as string), signedEuros(n(scenario[i] as string) - n(base[i] as string))]),
      }}
    >
      <EChart build={build} deps={[base, scenario]} height={260} label="Resultado de cada mes: plan frente a escenario" />
    </ChartCard>
  );
}

// ------------------------------------------------------------------------- cascada por palanca

export function WaterfallChart({ lab }: { lab: Lab }) {
  const effects = lab.descomposicion.efectos;
  const start = n(lab.base.indicadores.resultado_total);
  const end = n(lab.escenario.indicadores.resultado_total);
  // Posición de cada escalón: solo para dibujar. Los importes que se leen son los del motor.
  const steps = effects.reduce<{ label: string; value: number; from: number; to: number; text: string }[]>((acc, e) => {
    const from = acc.length > 0 ? (acc[acc.length - 1]?.to ?? start) : start;
    const value = n(e.efecto_resultado);
    return [...acc, { label: e.etiqueta, value, from, to: from + value, text: e.efecto_resultado }];
  }, []);
  const labels = ["Plan", ...steps.map((s) => s.label), "Escenario"];
  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const narrow = isNarrow(width);
    // Cada escalón se dibuja entre sus extremos (también al cruzar el cero); los totales, desde el cero.
    const bars = [
      { from: 0, to: start, color: theme.total },
      ...steps.map((s) => ({ from: s.from, to: s.to, color: s.value >= 0 ? theme.positive : theme.negative })),
      { from: 0, to: end, color: theme.total },
    ];
    const shortLabel = (value: string) => (value.length > 22 ? `${value.slice(0, 21)}…` : value);
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: 16, top: 16, bottom: narrow ? 56 : 8, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "item",
        formatter: (params: { dataIndex: number }) => {
          const i = params.dataIndex;
          if (i === 0) return tooltipHtml(theme, "Resultado del plan", [{ label: "Resultado", value: formatEuros(start), strong: true }]);
          if (i === labels.length - 1) return tooltipHtml(theme, "Resultado del escenario", [{ label: "Resultado", value: formatEuros(end), strong: true }]);
          const step = steps[i - 1];
          return tooltipHtml(theme, step?.label ?? "", [{ label: "Efecto en el resultado", value: signedEuros(step?.text ?? "0"), strong: true }], "Incluye su interacción con las palancas anteriores.");
        },
      },
      xAxis: { ...categoryAxis(theme), data: labels, axisLabel: { ...categoryAxis(theme).axisLabel, formatter: shortLabel, interval: 0, rotate: narrow ? 35 : 0, hideOverlap: true } },
      yAxis: valueAxis(theme, formatEurosCompact),
      series: [
        {
          id: "cascada",
          type: "custom",
          encode: { x: 0, y: [1, 2] },
          data: bars.map((bar, index) => [index, bar.from, bar.to, bar.color]),
          renderItem: (_: unknown, api: { value: (dim: number) => number | string; coord: (point: number[]) => number[]; size: (point: number[]) => number[] }) => {
            const index = Number(api.value(0));
            const top = api.coord([index, Number(api.value(1))]);
            const bottom = api.coord([index, Number(api.value(2))]);
            const barWidth = Math.min((api.size([1, 0])[0] ?? 40) * 0.55, 44);
            return {
              type: "rect",
              shape: { x: (top[0] ?? 0) - barWidth / 2, y: Math.min(top[1] ?? 0, bottom[1] ?? 0), width: barWidth, height: Math.max(Math.abs((top[1] ?? 0) - (bottom[1] ?? 0)), 1.5), r: 3 },
              style: { fill: String(api.value(3)) },
            };
          },
        },
      ],
    };
  };
  return (
    <ChartCard
      title="Del plan al escenario"
      description="Qué palanca aporta cuánto al resultado. Se aplican una a una en un orden fijo, así que cada efecto incluye su interacción con las anteriores y la suma es exactamente el cambio total."
      legend={
        <>
          <LegendItem color="var(--chart-1)" label="Aporta" />
          <LegendItem color="var(--status-critical)" label="Resta" />
          <LegendItem color="var(--muted-foreground)" label="Resultado" />
        </>
      }
      table={{
        columns: ["Paso", "Efecto en el resultado", "Efecto en la caja final"],
        rows: [
          ["Resultado del plan", formatEuros(lab.base.indicadores.resultado_total), formatEuros(lab.base.indicadores.caja_final)],
          ...effects.map((e) => [e.etiqueta, signedEuros(e.efecto_resultado), signedEuros(e.efecto_caja_final)]),
          ["Resultado del escenario", formatEuros(lab.escenario.indicadores.resultado_total), formatEuros(lab.escenario.indicadores.caja_final)],
        ],
      }}
    >
      {effects.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Mueve una palanca y verás aquí qué aporta cada una.</p>
      ) : (
        <EChart build={build} deps={[effects, start, end]} height={300} label="Cascada del resultado del plan al escenario, por palanca" />
      )}
    </ChartCard>
  );
}

// ------------------------------------------------------------------------------------ tornado

export function TornadoChart({ lab }: { lab: Lab }) {
  const rows = lab.sensibilidad.filas
    .map((row) => ({ row, size: Math.max(Math.abs(n(row.bajo?.resultado ?? "0")), Math.abs(n(row.alto?.resultado ?? "0"))) }))
    .filter((r) => r.size > 0)
    .sort((a, b) => a.size - b.size)
    .map((r) => r.row);
  const label = (row: (typeof rows)[number]) => `${row.etiqueta} (±${row.paso} ${row.unidad})`;
  const build = ({ theme, fontFamily }: ChartContext) => ({
    ...baseOption(theme, fontFamily),
    grid: { left: 8, right: 24, top: 8, bottom: 4, containLabel: true },
    tooltip: {
      ...baseOption(theme, fontFamily).tooltip,
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const row = rows[params[0]?.dataIndex ?? 0];
        if (!row) return "";
        return tooltipHtml(theme, label(row), [
          { color: theme.negative, label: `Baja ${row.paso} ${row.unidad}`, value: row.bajo ? signedEuros(row.bajo.resultado) : "fuera de rango" },
          { color: theme.series[0], label: `Sube ${row.paso} ${row.unidad}`, value: row.alto ? signedEuros(row.alto.resultado) : "fuera de rango" },
        ]);
      },
    },
    xAxis: valueAxis(theme, formatEurosCompact),
    yAxis: { ...categoryAxis(theme), data: rows.map(label), axisLabel: { ...categoryAxis(theme).axisLabel, width: 150, overflow: "truncate" } },
    series: [
      { id: "baja", name: "Baja", type: "bar", data: rows.map((r) => (r.bajo ? n(r.bajo.resultado) : 0)), itemStyle: { color: theme.negative, borderRadius: 3 }, barMaxWidth: 14 },
      { id: "sube", name: "Sube", type: "bar", data: rows.map((r) => (r.alto ? n(r.alto.resultado) : 0)), itemStyle: { color: theme.series[0], borderRadius: 3 }, barMaxWidth: 14 },
    ],
  });
  return (
    <ChartCard
      title="¿Qué palanca pesa más?"
      description={`Cuánto cambia el resultado si mueves cada palanca sola, un paso arriba y abajo. ${lab.sensibilidad.aviso}`}
      legend={
        <>
          <LegendItem color="var(--status-critical)" label="Si baja" />
          <LegendItem color="var(--chart-1)" label="Si sube" />
        </>
      }
      table={{
        columns: ["Palanca (paso)", "Si baja: resultado", "Si sube: resultado", "Si baja: caja mínima", "Si sube: caja mínima"],
        rows: lab.sensibilidad.filas.map((r) => [
          `${r.etiqueta} (±${r.paso} ${r.unidad})`,
          r.bajo ? signedEuros(r.bajo.resultado) : "fuera de rango",
          r.alto ? signedEuros(r.alto.resultado) : "fuera de rango",
          r.bajo ? signedEuros(r.bajo.caja_minima) : "fuera de rango",
          r.alto ? signedEuros(r.alto.caja_minima) : "fuera de rango",
        ]),
      }}
    >
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">Ninguna palanca cambia el resultado con este plan.</p>
      ) : (
        <EChart build={build} deps={rows} height={Math.max(180, rows.length * 44 + 24)} label="Efecto de cada palanca sobre el resultado, un paso arriba y abajo" />
      )}
    </ChartCard>
  );
}
