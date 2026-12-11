"use client";

import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { EChart } from "@/components/charts/echart";
import type { Af2Chart, Af2Series } from "@/lib/af2-package";
import { formatDate, formatEuros, formatEurosCompact } from "@/lib/format";

/** Importe que llega como texto del motor; solo aquí, para dibujar, pasa a número. Un hueco sigue siendo hueco. */
const amount = (value: string | null): number | null => (value === null ? null : Number(value));

const SCENARIO_LABELS: Record<string, string> = { base: "Base", downside: "Adverso", upside: "Favorable" };

/** Nombre corto de una serie para la leyenda: su escenario si lo tiene, o su etiqueta. */
export function seriesName(series: Af2Series): string {
  return series.escenario ? (SCENARIO_LABELS[series.escenario] ?? series.escenario) : series.etiqueta;
}

/**
 * Gráfica de líneas de un paquete de resultados: una línea por serie, con el umbral rotulado.
 * Todo es previsión, así que las líneas van discontinuas; el escenario adverso se distingue
 * además por el color y por el trazo, no solo por el color. Los huecos no se rellenan.
 */
export function PackageLineChart({ chart, series }: { chart: Af2Chart; series: Af2Series[] }) {
  const axis = series[0]?.puntos ?? [];
  const threshold = amount(chart.umbral);
  const summary = series
    .map((item) => {
      const known = item.puntos.filter((point) => point.valor !== null);
      const lowest = known.reduce<(typeof known)[number] | null>((min, point) => (min === null || Number(point.valor) < Number(min.valor) ? point : min), null);
      return lowest ? `${seriesName(item)}: mínimo de ${formatEuros(lowest.valor!)} en la ${(lowest.etiqueta ?? lowest.x).toLowerCase()}` : `${seriesName(item)}: sin datos`;
    })
    .join("; ");
  return (
    <EChart
      height={320}
      deps={[chart, series]}
      label={`${chart.titulo}. ${summary}.${chart.umbral_etiqueta ? ` Umbral: ${chart.umbral_etiqueta}.` : ""}`}
      build={({ theme, fontFamily, width }) => {
        const colors = [theme.series[0], theme.negative, theme.series[2]];
        return {
          ...baseOption(theme, fontFamily),
          grid: { left: 8, right: 24, top: 40, bottom: 8, containLabel: true },
          legend: { top: 0, left: 0, icon: "roundRect", itemWidth: 14, itemHeight: 3, textStyle: { color: theme.inkSecondary, fontSize: 12 }, data: series.map(seriesName) },
          tooltip: {
            ...baseOption(theme, fontFamily).tooltip,
            trigger: "axis",
            formatter: (params: { dataIndex: number }[]) => {
              const index = params[0]?.dataIndex ?? 0;
              const point = axis[index];
              if (!point) return "";
              return tooltipHtml(
                theme,
                `${point.etiqueta ?? point.x} · hasta el ${formatDate(point.x)}`,
                series.map((item, position) => {
                  const value = item.puntos[index]?.valor ?? null;
                  return { color: colors[position % colors.length], label: seriesName(item), value: value === null ? "Sin dato" : formatEuros(value), dashed: true };
                }),
                "Previsión, no dato real.",
              );
            },
          },
          xAxis: {
            ...categoryAxis(theme),
            boundaryGap: false,
            data: axis.map((point) => (point.etiqueta ?? point.x).replace(/^Semana /, "S")),
            axisLabel: { ...categoryAxis(theme).axisLabel, interval: width < 560 ? 2 : 0, hideOverlap: true },
          },
          yAxis: valueAxis(theme, formatEurosCompact),
          series: series.map((item, position) => ({
            name: seriesName(item),
            type: "line" as const,
            data: item.puntos.map((point) => amount(point.valor)),
            connectNulls: false,
            symbol: position === 0 ? "circle" : "diamond",
            symbolSize: 7,
            lineStyle: { color: colors[position % colors.length], width: 2, type: position === 0 ? ([6, 5] as number[]) : ([2, 4] as number[]) },
            itemStyle: { color: colors[position % colors.length], borderColor: theme.surface, borderWidth: 2 },
            emphasis: { focus: "none" as const },
            ...(position === 0 && threshold !== null
              ? {
                  markLine: {
                    silent: true,
                    symbol: "none",
                    lineStyle: { color: theme.ink, width: 1, type: "solid" as const },
                    label: { show: true, position: "insideEndTop" as const, formatter: chart.umbral_etiqueta ?? "", color: theme.inkSecondary, fontSize: 12 },
                    data: [{ yAxis: threshold }],
                  },
                }
              : {}),
          })),
        };
      }}
    />
  );
}
