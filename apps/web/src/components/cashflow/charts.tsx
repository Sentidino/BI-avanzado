"use client";

import { useRouter } from "next/navigation";

import { EChart, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, valueAxis, type ChartTheme } from "@/components/charts/theme";
import {
  formatEuros,
  formatEurosCompact,
  formatMonth,
  formatMonthShort,
  formatMonthYearShort,
  formatPercent,
} from "@/lib/format";

/** Convierte a número solo para dibujar. `null` se queda sin marca en la gráfica. */
const num = (value: string | null) => (value === null ? null : Number(value));
const signed = (value: number, format: (v: number) => string) =>
  `${value > 0 ? "+" : value < 0 ? "\u2212" : ""}${format(Math.abs(value))}`;
const isNarrow = (width: number) => width < 560;

// --- Puente: del EBITDA a la variación de caja -----------------------------------------------

export type BridgeStep = {
  id: string;
  nombre: string;
  tipo: "inicio" | "paso" | "subtotal" | "total";
  valor: string;
};

type Bar = { step: BridgeStep; value: number; start: number; end: number };

function bridgeBars(steps: BridgeStep[]): Bar[] {
  let running = 0;
  return steps.map((step) => {
    const value = Number(step.valor);
    if (step.tipo === "paso") {
      const start = running;
      running += value;
      return { step, value, start, end: running };
    }
    // Inicio, subtotales y total se apoyan en cero y fijan el acumulado.
    running = value;
    return { step, value, start: 0, end: value };
  });
}

const BRIDGE_NOTES: Record<string, string> = {
  ebitda: "Resultado de la actividad antes de amortizaciones, intereses e impuestos.",
  impuestos: "Impuesto sobre beneficios devengado en el periodo.",
  otros_resultados: "Resultados excepcionales y otros que no forman parte del EBITDA.",
  clientes: "Si el saldo que deben los clientes sube, hay ventas que aún no son caja.",
  existencias: "Comprar más stock del que se vende inmoviliza caja.",
  proveedores: "Si se debe más a proveedores, se ha pagado menos de lo comprado.",
  otro_circulante: "IVA, Seguridad Social, anticipos y otros saldos a corto plazo.",
  flujo_caja_operativo: "Caja que genera o consume la actividad.",
  inversiones: "Compras de inmovilizado, netas de ventas.",
  flujo_caja_libre: "Lo que queda tras sostener la actividad y pagar las inversiones.",
  financiero: "Intereses y otros resultados financieros.",
  financiacion: "Préstamos recibidos o devueltos, aportaciones y dividendos.",
  sin_clasificar: "Movimientos de cuentas sin línea asignada. Revisa el plan de cuentas.",
  variacion_tesoreria: "Cuánto ha cambiado el saldo de caja y bancos.",
};

export function BridgeChart({
  steps,
  hrefs,
  notes = BRIDGE_NOTES,
  label = "Puente de caja",
  effects = { positive: "Aporta caja", negative: "Consume caja" },
}: {
  /** Nombre de la gráfica para lectores de pantalla. */
  label?: string;
  steps: BridgeStep[];
  /** Enlace de cada paso (por id): un clic profundiza en esa partida. */
  hrefs?: Record<string, string>;
  notes?: Record<string, string>;
  /** Cómo se llama en el tooltip un paso que suma y uno que resta. */
  effects?: { positive: string; negative: string };
}) {
  const router = useRouter();
  const bars = bridgeBars(steps);
  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const colorOf = (bar: Bar) =>
      bar.step.tipo !== "paso" ? theme.total : bar.value >= 0 ? theme.positive : theme.negative;
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: 16, top: 34, bottom: 8, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "item",
        formatter: (params: { dataIndex: number }) => {
          const bar = bars[params.dataIndex];
          if (!bar) return "";
          const rows =
            bar.step.tipo === "paso"
              ? [
                  { color: colorOf(bar), label: bar.value >= 0 ? effects.positive : effects.negative, value: signed(bar.value, formatEuros), strong: true },
                  { label: "Acumulado tras este paso", value: formatEuros(bar.end) },
                ]
              : [{ color: colorOf(bar), label: "Importe", value: formatEuros(bar.value), strong: true }];
          return tooltipHtml(theme, bar.step.nombre, rows, notes[bar.step.id] ?? (hrefs?.[bar.step.id] ? "Clic para ver el detalle." : undefined));
        },
      },
      xAxis: {
        ...categoryAxis(theme),
        data: bars.map((bar) => bar.step.nombre),
        axisLabel: {
          ...categoryAxis(theme).axisLabel,
          interval: 0,
          width: Math.min(110, (width - 70) / bars.length - 6),
          overflow: "break",
          lineHeight: 15,
          fontWeight: (_: string, index: number) => (bars[index]?.step.tipo === "paso" ? 400 : 600),
          color: (_: string, index: number) =>
            bars[index]?.step.tipo === "paso" ? theme.inkMuted : theme.ink,
        },
      },
      // Aire arriba y abajo para que las cifras no pisen el eje ni el borde.
      yAxis: {
        ...valueAxis(theme, formatEurosCompact),
        min: (extent: { min: number; max: number }) => Math.min(0, extent.min) - (extent.max - Math.min(0, extent.min)) * 0.1,
        max: (extent: { min: number; max: number }) => Math.max(0, extent.max) + (Math.max(0, extent.max) - extent.min) * 0.08,
        axisLabel: { ...valueAxis(theme, formatEurosCompact).axisLabel, showMinLabel: false, showMaxLabel: false },
      },
      series: [
        {
          id: "puente",
          type: "custom",
          encode: { x: 0, y: [1, 2] },
          data: bars.map((bar, index) => [index, bar.start, bar.end]),
          renderItem: (
            _params: unknown,
            api: {
              value: (i: number) => number;
              coord: (p: number[]) => number[];
              size: (p: number[]) => number[];
            },
          ) => {
            const index = api.value(0);
            const bar = bars[index];
            if (!bar) return null;
            const from = api.coord([index, bar.start]) as [number, number];
            const to = api.coord([index, bar.end]) as [number, number];
            const band = (api.size([1, 0]) as [number, number])[0];
            const barWidth = Math.min(band * 0.6, 58);
            const x = from[0] - barWidth / 2;
            const up = to[1] <= from[1];
            const top = Math.min(from[1], to[1]);
            const height = Math.max(Math.abs(to[1] - from[1]), 2);
            const r = Math.min(4, height / 2);
            const children: unknown[] = [
              {
                type: "rect",
                shape: { x, y: top, width: barWidth, height, r: up ? [r, r, 0, 0] : [0, 0, r, r] },
                style: { fill: colorOf(bar) },
                emphasis: { style: { opacity: 0.82 } },
              },
              {
                type: "text",
                style: {
                  text: bar.step.tipo === "paso" ? signed(bar.value, formatEurosCompact) : formatEurosCompact(bar.value),
                  x: from[0],
                  y: up ? top - 7 : top + height + 7,
                  align: "center",
                  verticalAlign: up ? "bottom" : "top",
                  fill: theme.ink,
                  fontFamily,
                  fontSize: 12,
                  fontWeight: bar.step.tipo === "paso" ? 500 : 600,
                },
                silent: true,
              },
            ];
            if (index < bars.length - 1) {
              // Hilo que lleva el acumulado hasta la barra siguiente.
              children.push({
                type: "line",
                shape: { x1: x + barWidth, y1: to[1], x2: x + band, y2: to[1] },
                style: { stroke: theme.axis, lineWidth: 1 },
                silent: true,
              });
            }
            return { type: "group", children };
          },
        },
      ],
    };
  };
  return (
    <div className="overflow-x-auto">
      <div style={{ minWidth: Math.max(560, bars.length * 80) }}>
        <EChart
          build={build}
          deps={steps}
          height={360}
          onSelect={
            hrefs
              ? (index) => {
                  const href = hrefs[bars[index]?.step.id ?? ""];
                  if (href) router.push(href, { scroll: false });
                }
              : undefined
          }
          label={`${label}: ${bars.map((b) => `${b.step.nombre} ${formatEuros(b.value)}`).join(", ")}`}
        />
      </div>
    </div>
  );
}

// --- Evolución mensual ----------------------------------------------------------------------

export type EvolutionRow = {
  mes: string;
  ebitda: string | null;
  flujo_caja_libre: string | null;
  flujo_caja_operativo: string | null;
  inversiones: string | null;
  tesoreria: string | null;
};

const monthAxis = (theme: ChartTheme, months: string[], width: number) => ({
  ...categoryAxis(theme),
  data: months,
  axisLabel: {
    ...categoryAxis(theme).axisLabel,
    formatter: (value: string) =>
      value.slice(5, 7) === "01" || value === months[0] ? formatMonthYearShort(value) : formatMonthShort(value),
    interval: isNarrow(width) ? 1 : 0,
    hideOverlap: true,
  },
  axisPointer: { type: "shadow" as const, shadowStyle: { color: theme.dark ? "rgba(255,255,255,0.05)" : "rgba(15,23,41,0.05)" } },
});

export function FreeCashFlowChart({ rows }: { rows: EvolutionRow[] }) {
  const build = ({ theme, fontFamily, width }: ChartContext) => ({
    ...baseOption(theme, fontFamily),
    grid: { left: 8, right: 16, top: 16, bottom: 4, containLabel: true },
    tooltip: {
      ...baseOption(theme, fontFamily).tooltip,
      trigger: "axis",
      formatter: (params: { dataIndex: number }[]) => {
        const row = rows[params[0]?.dataIndex ?? -1];
        if (!row) return "";
        const fcl = num(row.flujo_caja_libre);
        const show = (v: string | null) => (v === null ? "—" : formatEuros(v));
        return tooltipHtml(theme, formatMonth(row.mes), [
          { color: theme.total, dashed: true, label: "EBITDA", value: show(row.ebitda) },
          { label: "Flujo de caja operativo", value: show(row.flujo_caja_operativo) },
          { label: "Inversiones", value: show(row.inversiones) },
          { color: (fcl ?? 0) >= 0 ? theme.positive : theme.negative, label: "Flujo de caja libre", value: show(row.flujo_caja_libre), strong: true },
        ]);
      },
    },
    xAxis: monthAxis(theme, rows.map((r) => r.mes), width),
    yAxis: valueAxis(theme, formatEurosCompact),
    series: [
      {
        id: "fcl",
        name: "Flujo de caja libre",
        type: "bar",
        barMaxWidth: 26,
        barCategoryGap: "38%",
        data: rows.map((row) => {
          const value = num(row.flujo_caja_libre);
          return {
            value,
            itemStyle: {
              color: (value ?? 0) >= 0 ? theme.positive : theme.negative,
              borderRadius: (value ?? 0) >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
            },
          };
        }),
        emphasis: { focus: "none" },
        markLine: {
          silent: true,
          symbol: "none",
          label: { show: false },
          lineStyle: { color: theme.axis, width: 1, type: "solid" },
          data: [{ yAxis: 0 }],
        },
      },
      {
        id: "ebitda",
        name: "EBITDA",
        type: "line",
        data: rows.map((row) => num(row.ebitda)),
        symbol: "circle",
        symbolSize: 7,
        showSymbol: !isNarrow(width),
        lineStyle: { color: theme.total, width: 2 },
        itemStyle: { color: theme.total, borderColor: theme.surface, borderWidth: 2 },
        z: 3,
      },
    ],
  });
  return (
    <EChart
      build={build}
      deps={rows}
      height={260}
      group="evolucion-caja"
      label="Flujo de caja libre y EBITDA de cada mes"
    />
  );
}

export function CashBalanceChart({ rows }: { rows: EvolutionRow[] }) {
  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const values = rows.map((row) => num(row.tesoreria));
    const negative = values.some((v) => v !== null && v < 0);
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: 16, top: 16, bottom: 4, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "axis",
        formatter: (params: { dataIndex: number }[]) => {
          const index = params[0]?.dataIndex ?? -1;
          const row = rows[index];
          if (!row) return "";
          const now = num(row.tesoreria);
          const before = index > 0 ? num(rows[index - 1]?.tesoreria ?? null) : null;
          const lines = [
            { color: theme.series[0], label: "Caja a fin de mes", value: now === null ? "—" : formatEuros(now), strong: true },
          ];
          if (now !== null && before !== null) {
            lines.push({ color: "", label: "Cambio en el mes", value: signed(now - before, formatEuros), strong: false });
          }
          return tooltipHtml(theme, formatMonth(row.mes), lines);
        },
      },
      xAxis: monthAxis(theme, rows.map((r) => r.mes), width),
      yAxis: { ...valueAxis(theme, formatEurosCompact), scale: !negative, min: negative ? undefined : 0 },
      series: [
        {
          id: "caja",
          name: "Caja",
          type: "line",
          data: values,
          symbol: "circle",
          symbolSize: 7,
          showSymbol: !isNarrow(width),
          lineStyle: { color: theme.series[0], width: 2 },
          itemStyle: { color: theme.series[0], borderColor: theme.surface, borderWidth: 2 },
          areaStyle: { color: theme.series[0], opacity: 0.1 },
          endLabel: {
            show: !isNarrow(width),
            formatter: (p: { value: number }) => formatEurosCompact(p.value),
            color: theme.ink,
            fontWeight: 600,
            fontSize: 12,
            distance: 8,
          },
          markLine: negative
            ? { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: theme.axis, width: 1, type: "solid" }, data: [{ yAxis: 0 }] }
            : undefined,
        },
      ],
      ...(isNarrow(width) ? {} : { grid: { left: 8, right: 64, top: 16, bottom: 4, containLabel: true } }),
    };
  };
  return (
    <EChart
      build={build}
      deps={rows}
      height={200}
      group="evolucion-caja"
      label="Saldo de caja y bancos a fin de cada mes"
    />
  );
}

// --- Proyección por escenarios --------------------------------------------------------------

export type ScenarioSeries = {
  id: "prudente" | "esperado" | "optimista";
  nombre: string;
  meses: { mes: string; caja: string; flujo_caja_libre: string; ingresos: string }[];
};

/** Color fijo por escenario: no cambia aunque cambien los datos. */
export function scenarioColor(theme: ChartTheme, id: ScenarioSeries["id"]): string {
  return id === "esperado" ? theme.series[0] : id === "prudente" ? theme.series[1] : theme.series[2];
}

export function ScenarioChart({
  scenarios,
  startCash,
  startLabel,
  startAxisLabel,
}: {
  scenarios: ScenarioSeries[];
  startCash: string;
  /** Título del punto de partida en el tooltip, p. ej. "Caja a 31 oct 2026". */
  startLabel: string;
  startAxisLabel: string;
}) {
  const months = scenarios[0]?.meses.map((m) => m.mes) ?? [];
  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const narrow = isNarrow(width);
    const start = Number(startCash);
    const all = [start, ...scenarios.flatMap((s) => s.meses.map((m) => Number(m.caja)))];
    const crossesZero = Math.min(...all) < 0;
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: narrow ? 16 : 92, top: 20, bottom: 4, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: theme.axis, width: 1, type: "solid" } },
        formatter: (params: { dataIndex: number }[]) => {
          const index = params[0]?.dataIndex ?? 0;
          if (index === 0) {
            return tooltipHtml(theme, startLabel, [{ label: "Punto de partida", value: formatEuros(start), strong: true }]);
          }
          const month = months[index - 1];
          if (!month) return "";
          const rows = [...scenarios]
            .sort((a, b) => Number(b.meses[index - 1]?.caja ?? 0) - Number(a.meses[index - 1]?.caja ?? 0))
            .map((s) => ({
              color: scenarioColor(theme, s.id),
              label: s.nombre,
              value: formatEuros(s.meses[index - 1]?.caja ?? "0"),
              strong: s.id === "esperado",
            }));
          const expected = scenarios.find((s) => s.id === "esperado")?.meses[index - 1];
          return tooltipHtml(
            theme,
            `Caja a fin de ${formatMonth(month)}`,
            rows,
            expected ? `Esperado: caja libre del mes ${signed(Number(expected.flujo_caja_libre), formatEuros)}` : undefined,
          );
        },
      },
      xAxis: {
        ...categoryAxis(theme),
        boundaryGap: false,
        data: ["inicio", ...months],
        axisLabel: {
          ...categoryAxis(theme).axisLabel,
          formatter: (value: string) =>
            value === "inicio" ? startAxisLabel : value.slice(5, 7) === "01" ? formatMonthYearShort(value) : formatMonthShort(value),
          interval: narrow ? 2 : 0,
          hideOverlap: true,
        },
      },
      yAxis: { ...valueAxis(theme, formatEurosCompact), scale: true },
      series: scenarios.map((scenario) => {
        const color = scenarioColor(theme, scenario.id);
        const main = scenario.id === "esperado";
        return {
          id: scenario.id,
          name: scenario.nombre,
          type: "line",
          data: [start, ...scenario.meses.map((m) => Number(m.caja))],
          symbol: "circle",
          symbolSize: 7,
          showSymbol: false,
          lineStyle: { color, width: main ? 3 : 2 },
          itemStyle: { color, borderColor: theme.surface, borderWidth: 2 },
          emphasis: { focus: "none", lineStyle: { width: main ? 3 : 2 } },
          z: main ? 4 : 3,
          endLabel: {
            show: !narrow,
            formatter: () => scenario.nombre,
            color: theme.ink,
            fontSize: 12,
            fontWeight: main ? 600 : 500,
            distance: 8,
          },
          labelLayout: { moveOverlap: "shiftY" },
          // Siempre se declaran, aunque vacías: al actualizar, ECharts conserva lo que no se nombra.
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: theme.negative, width: 1, type: "solid" },
            label: { formatter: "Sin caja", position: "insideEndBottom", color: theme.inkSecondary, fontSize: 11.5 },
            data: main && crossesZero ? [{ yAxis: 0 }] : [],
          },
          markArea: {
            silent: true,
            itemStyle: { color: theme.dangerTint },
            data: main && crossesZero ? [[{ yAxis: 0 }, { yAxis: -1e13 }]] : [],
          },
        };
      }),
    };
  };
  return (
    <EChart
      build={build}
      deps={scenarios}
      height={340}
      label={`Proyección de caja a doce meses: ${scenarios
        .map((s) => `${s.nombre} termina en ${formatEuros(s.meses.at(-1)?.caja ?? "0")}`)
        .join(", ")}`}
    />
  );
}

// --- Barras horizontales (antigüedad, deudores) ---------------------------------------------

export type HBarRow = {
  nombre: string;
  valor: string;
  tone?: "neutral" | 0 | 1 | 2 | 3;
  /** Un clic en la barra lleva aquí: filtro cruzado o detalle. */
  href?: string;
  /** Barra del filtro activo: las demás se atenúan. */
  selected?: boolean;
};

export function HBarChart({ rows, label, totalLabel }: { rows: HBarRow[]; label: string; totalLabel: string }) {
  const router = useRouter();
  const anySelected = rows.some((row) => row.selected);
  const clickable = rows.some((row) => row.href);
  const total = rows.reduce((sum, row) => sum + Number(row.valor), 0);
  const build = ({ theme, fontFamily, width }: ChartContext) => ({
    ...baseOption(theme, fontFamily),
    grid: { left: 8, right: 76, top: 4, bottom: 0, containLabel: true },
    tooltip: {
      ...baseOption(theme, fontFamily).tooltip,
      trigger: "item",
      formatter: (params: { dataIndex: number; color: string }) => {
        const row = rows[params.dataIndex];
        if (!row) return "";
        return tooltipHtml(theme, row.nombre, [
          { color: params.color, label: "Importe", value: formatEuros(row.valor), strong: true },
          { label: totalLabel, value: total ? formatPercent((Number(row.valor) / total) * 100) : "—" },
        ], row.href ? (row.selected ? "Clic para quitar el filtro." : "Clic para filtrar la página.") : undefined);
      },
    },
    xAxis: { ...valueAxis(theme, formatEurosCompact), splitNumber: 3, axisLabel: { show: false }, splitLine: { show: false } },
    yAxis: {
      ...categoryAxis(theme),
      inverse: true,
      data: rows.map((row) => row.nombre),
      axisLine: { show: false },
      axisLabel: {
        color: theme.inkSecondary,
        fontSize: 12.5,
        width: isNarrow(width) ? 110 : 150,
        overflow: "truncate",
        margin: 10,
      },
    },
    series: [
      {
        id: "barras",
        type: "bar",
        barMaxWidth: 18,
        barCategoryGap: "42%",
        data: rows.map((row) => ({
          value: Number(row.valor),
          itemStyle: {
            color: row.tone === "neutral" ? theme.neutralFill : theme.ramp[row.tone ?? 1],
            borderRadius: [0, 4, 4, 0],
            opacity: anySelected && !row.selected ? 0.35 : 1,
          },
        })),
        label: {
          show: true,
          position: "right",
          distance: 8,
          formatter: (p: { value: number }) => formatEurosCompact(p.value),
          color: theme.ink,
          fontSize: 12,
          fontWeight: 500,
        },
      },
    ],
  });
  return (
    <EChart
      build={build}
      deps={rows}
      height={Math.max(96, rows.length * 38 + 8)}
      label={label}
      onSelect={
        clickable
          ? (index) => {
              const href = rows[index]?.href;
              if (href) router.push(href, { scroll: false });
            }
          : undefined
      }
    />
  );
}
