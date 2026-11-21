"use client";

import { scenarioColor } from "@/components/cashflow/charts";
import { EChart, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import {
  formatDate,
  formatEuros,
  formatEurosCompact,
  formatMonth,
  formatMonthShort,
  formatMonthYearShort,
} from "@/lib/format";

const isNarrow = (width: number) => width < 560;
const HISTORY_MONTHS = 24;

type Point = { mes: string; valor: string; inf80: string; sup80: string; inf95: string; sup95: string };

/** Con transparencia, para las bandas de confianza: mismo tono que la línea, más tenue. */
function tint(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${alpha})`;
}

// --- Serie mensual: lo real en línea continua, lo previsto en discontinua con su banda ---------

export function ForecastChart({
  name,
  history,
  points,
}: {
  name: string;
  history: { mes: string; valor: string }[];
  points: Point[];
}) {
  const past = history.slice(-HISTORY_MONTHS);
  const months = [...past.map((p) => p.mes), ...points.map((p) => p.mes)];
  const split = past.length;

  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const narrow = isNarrow(width);
    const color = theme.series[0];
    const before = <T,>(values: T[]) => [...values, ...points.map(() => null)];
    // La previsión arranca en el último mes real para que la línea no se corte.
    const after = (pick: (p: Point) => number, join: boolean) => [
      ...past.map((p, index) => (join && index === split - 1 ? Number(p.valor) : null)),
      ...points.map(pick),
    ];
    const band = (id: string, low: (p: Point) => number, high: (p: Point) => number, alpha: number) => [
      {
        id: `${id}-base`,
        name: `${id}-base`,
        type: "line",
        stack: id,
        stackStrategy: "all",
        data: after(low, false),
        symbol: "none",
        lineStyle: { opacity: 0 },
        silent: true,
        tooltip: { show: false },
        z: 1,
      },
      {
        id,
        name: id,
        type: "line",
        stack: id,
        stackStrategy: "all",
        data: after((p) => high(p) - low(p), false),
        symbol: "none",
        lineStyle: { opacity: 0 },
        areaStyle: { color: tint(color, alpha) },
        silent: true,
        tooltip: { show: false },
        z: 1,
      },
    ];
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: 16, top: 28, bottom: 4, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: theme.axis, width: 1, type: "solid" } },
        formatter: (params: { dataIndex: number }[]) => {
          const index = params[0]?.dataIndex ?? 0;
          const month = months[index];
          if (!month) return "";
          if (index < split) {
            return tooltipHtml(theme, formatMonth(month), [
              { color, label: `${name} (real)`, value: formatEuros(past[index]?.valor ?? "0"), strong: true },
            ]);
          }
          const point = points[index - split];
          if (!point) return "";
          return tooltipHtml(
            theme,
            `${formatMonth(month)} · Previsión`,
            [
              { color, dashed: true, label: "Valor central", value: formatEuros(point.valor), strong: true },
              { color: tint(color, 0.45), label: "Intervalo al 80 %", value: `${formatEuros(point.inf80)} a ${formatEuros(point.sup80)}` },
              { color: tint(color, 0.22), label: "Intervalo al 95 %", value: `${formatEuros(point.inf95)} a ${formatEuros(point.sup95)}` },
            ],
            "Es una estimación: el valor real puede quedar fuera del intervalo.",
          );
        },
      },
      xAxis: {
        ...categoryAxis(theme),
        boundaryGap: false,
        data: months,
        axisLabel: {
          ...categoryAxis(theme).axisLabel,
          formatter: (value: string) => (value.slice(5, 7) === "01" ? formatMonthYearShort(value) : formatMonthShort(value)),
          interval: narrow ? 5 : 2,
          hideOverlap: true,
        },
      },
      yAxis: { ...valueAxis(theme, formatEurosCompact), scale: true },
      series: [
        ...band("b95", (p) => Number(p.inf95), (p) => Number(p.sup95), theme.dark ? 0.16 : 0.1),
        ...band("b80", (p) => Number(p.inf80), (p) => Number(p.sup80), theme.dark ? 0.2 : 0.14),
        {
          id: "real",
          name: "Real",
          type: "line",
          data: before(past.map((p) => Number(p.valor))),
          symbol: "circle",
          symbolSize: 7,
          showSymbol: false,
          lineStyle: { color, width: 2 },
          itemStyle: { color, borderColor: theme.surface, borderWidth: 2 },
          emphasis: { focus: "none", lineStyle: { width: 2 } },
          z: 4,
          markArea: {
            silent: true,
            itemStyle: { color: "transparent" },
            label: {
              show: true,
              position: "insideTopLeft",
              formatter: "Previsión",
              color: theme.inkSecondary,
              fontSize: 12,
              fontWeight: 600,
              distance: [8, 4],
            },
            data: points.length ? [[{ xAxis: months[split - 1] ?? months[0] }, { xAxis: months.at(-1) }]] : [],
          },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: theme.axis, width: 1, type: "solid" },
            label: { show: false },
            data: points.length && split > 0 ? [{ xAxis: months[split - 1] }] : [],
          },
        },
        {
          id: "prevision",
          name: "Previsión",
          type: "line",
          data: after((p) => Number(p.valor), true),
          symbol: "circle",
          symbolSize: 7,
          showSymbol: false,
          lineStyle: { color, width: 2, type: [6, 5] },
          itemStyle: { color, borderColor: theme.surface, borderWidth: 2 },
          emphasis: { focus: "none", lineStyle: { width: 2 } },
          z: 5,
        },
      ],
    };
  };
  const last = points.at(-1);
  return (
    <EChart
      build={build}
      deps={[history, points]}
      height={340}
      label={`${name}: ${past.length} meses reales y ${points.length} meses de previsión${
        last ? `, que termina en ${formatEuros(last.valor)} en ${formatMonth(last.mes)}` : ""
      }`}
    />
  );
}

// --- Tesorería a 13 semanas: saldo previsto en tres escenarios -------------------------------

type Scenario = {
  id: "prudente" | "esperado" | "optimista";
  nombre: string;
  semanas: { semana: number; entradas: string; salidas: string; saldo: string }[];
};

export function TreasuryChart({
  scenarios,
  opening,
  weeks,
  date,
}: {
  scenarios: Scenario[];
  opening: string;
  weeks: { semana: number; desde: string; hasta: string }[];
  date: string;
}) {
  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const narrow = isNarrow(width);
    const start = Number(opening);
    const all = [start, ...scenarios.flatMap((s) => s.semanas.map((w) => Number(w.saldo)))];
    const crossesZero = Math.min(...all) < 0;
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: narrow ? 16 : 92, top: 28, bottom: 4, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: theme.axis, width: 1, type: "solid" } },
        formatter: (params: { dataIndex: number }[]) => {
          const index = params[0]?.dataIndex ?? 0;
          if (index === 0) {
            return tooltipHtml(theme, `Hoy, ${formatDate(date)}`, [
              { label: "Saldo de caja y bancos", value: formatEuros(start), strong: true },
            ]);
          }
          const week = weeks[index - 1];
          if (!week) return "";
          const rows = [...scenarios]
            .sort((a, b) => Number(b.semanas[index - 1]?.saldo ?? 0) - Number(a.semanas[index - 1]?.saldo ?? 0))
            .map((s) => ({
              color: scenarioColor(theme, s.id),
              dashed: true,
              label: s.nombre,
              value: formatEuros(s.semanas[index - 1]?.saldo ?? "0"),
              strong: s.id === "esperado",
            }));
          const expected = scenarios.find((s) => s.id === "esperado")?.semanas[index - 1];
          return tooltipHtml(
            theme,
            `Semana ${week.semana} · saldo previsto a ${formatDate(week.hasta)}`,
            rows,
            expected
              ? `Esperado: entran ${formatEuros(expected.entradas)} y salen ${formatEuros(expected.salidas)} esta semana.`
              : undefined,
          );
        },
      },
      xAxis: {
        ...categoryAxis(theme),
        boundaryGap: false,
        data: ["hoy", ...weeks.map((w) => `S${w.semana}`)],
        axisLabel: {
          ...categoryAxis(theme).axisLabel,
          formatter: (value: string) => (value === "hoy" ? "Hoy" : value),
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
          data: [start, ...scenario.semanas.map((w) => Number(w.saldo))],
          symbol: "circle",
          symbolSize: 7,
          showSymbol: false,
          // Todo lo que hay a la derecha de hoy es previsión: línea discontinua.
          lineStyle: { color, width: main ? 3 : 2, type: [6, 5] },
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
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: theme.negative, width: 1, type: "solid" },
            label: { formatter: "Sin caja", position: "insideEndBottom", color: theme.inkSecondary, fontSize: 11.5 },
            data: main && crossesZero ? [{ yAxis: 0 }] : [],
          },
          // La etiqueta «Previsión» va en una serie y la zona sin caja en otra: no se pisan.
          markArea: {
            silent: true,
            itemStyle: { color: main && crossesZero ? theme.dangerTint : "transparent" },
            label: {
              show: scenario.id === "prudente",
              position: "insideTopLeft",
              formatter: "Previsión",
              color: theme.inkSecondary,
              fontSize: 12,
              fontWeight: 600,
              distance: [8, 4],
            },
            data:
              scenario.id === "prudente"
                ? [[{ xAxis: "hoy" }, { xAxis: `S${weeks.at(-1)?.semana ?? 13}` }]]
                : main && crossesZero
                  ? [[{ yAxis: 0 }, { yAxis: -1e13 }]]
                  : [],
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
      label={`Previsión de tesorería a ${weeks.length} semanas: ${scenarios
        .map((s) => `${s.nombre} termina en ${formatEuros(s.semanas.at(-1)?.saldo ?? "0")}`)
        .join(", ")}`}
    />
  );
}
