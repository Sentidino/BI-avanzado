"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { EChart, useChartTheme, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { formatEurosCompact, formatPeriod, formatPeriodLong, formatValue, type Unit } from "@/lib/format";
import { cn } from "@/lib/utils";

export type TrendSeries = { id: string; nombre: string };
export type TrendPoint = { periodo: string; valores: Record<string, string | null>; href?: string };

/**
 * Evolución en líneas, hasta tres series con color fijo por posición. La leyenda activa y
 * desactiva series; con más de 24 puntos aparece el zoom temporal.
 */
export function TrendChart({
  points,
  series,
  unit,
  grain,
  label,
  height = 300,
}: {
  points: TrendPoint[];
  series: TrendSeries[];
  unit: Unit;
  grain: "mes" | "trimestre" | "anio";
  label: string;
  height?: number;
}) {
  const router = useRouter();
  const theme = useChartTheme();
  const [hidden, setHidden] = useState<string[]>([]);
  const zoom = points.length > 24;
  const clickable = points.some((p) => p.href);
  const axisFormat = (value: number) =>
    unit === "moneda" ? formatEurosCompact(value) : formatValue(String(value), unit);

  const build = ({ theme, fontFamily, width }: ChartContext) => {
    const narrow = width < 560;
    return {
      ...baseOption(theme, fontFamily),
      legend: { show: false },
      grid: { left: 8, right: 20, top: 16, bottom: zoom ? 44 : 4, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: theme.axis, width: 1, type: "solid" } },
        formatter: (params: { dataIndex: number }[]) => {
          const point = points[params[0]?.dataIndex ?? -1];
          if (!point) return "";
          return tooltipHtml(
            theme,
            formatPeriodLong(point.periodo, grain),
            series
              .filter((s) => !hidden.includes(s.nombre))
              .map((s) => ({
                color: theme.series[series.indexOf(s) as 0 | 1 | 2],
                label: s.nombre,
                value: formatValue(point.valores[s.id] ?? null, unit),
                strong: series.indexOf(s) === 0,
              })),
            point.href ? "Clic para ver el detalle de este periodo." : undefined,
          );
        },
      },
      xAxis: {
        ...categoryAxis(theme),
        boundaryGap: false,
        data: points.map((p) => p.periodo),
        axisLabel: {
          ...categoryAxis(theme).axisLabel,
          formatter: (value: string) => formatPeriod(value, grain),
          hideOverlap: true,
        },
      },
      yAxis: valueAxis(theme, axisFormat),
      dataZoom: zoom
        ? [
            { type: "inside" },
            {
              type: "slider",
              height: 22,
              bottom: 8,
              borderColor: theme.grid,
              fillerColor: theme.dark ? "rgba(57,135,229,0.18)" : "rgba(42,120,214,0.12)",
              handleStyle: { color: theme.series[0] },
              textStyle: { color: theme.inkMuted, fontSize: 11 },
              labelFormatter: (_: number, value: string) => formatPeriod(value, grain),
              startValue: Math.max(0, points.length - 24),
            },
          ]
        : undefined,
      series: series.map((s, index) => {
        const color = theme.series[index as 0 | 1 | 2];
        return {
          id: s.id,
          name: s.nombre,
          type: "line",
          data: points.map((p) => (p.valores[s.id] === null || p.valores[s.id] === undefined ? null : Number(p.valores[s.id]))),
          symbol: "circle",
          symbolSize: 8,
          showSymbol: !narrow && points.length <= 24,
          lineStyle: { color, width: index === 0 ? 2.5 : 2 },
          itemStyle: { color, borderColor: theme.surface, borderWidth: 2 },
          emphasis: { focus: "none" },
          z: 5 - index,
          markLine:
            index === 0
              ? { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: theme.axis, width: 1, type: "solid" }, data: [{ yAxis: 0 }] }
              : undefined,
        };
      }),
    };
  };

  return (
    <div>
      {series.length > 1 ? (
        <div role="group" aria-label="Series" className="mb-3 flex flex-wrap gap-1.5">
          {series.map((s, index) => {
            const off = hidden.includes(s.nombre);
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={!off}
                title={off ? "Mostrar la serie" : "Ocultar la serie"}
                onClick={() =>
                  setHidden((current) => {
                    const next = off ? current.filter((n) => n !== s.nombre) : [...current, s.nombre];
                    // Siempre queda al menos una serie a la vista.
                    return next.length >= series.length ? current : next;
                  })
                }
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-md border px-2.5 text-[13px] font-medium transition-colors outline-none hover:bg-accent/50 focus-visible:ring-3 focus-visible:ring-ring/50",
                  off && "text-muted-foreground line-through opacity-60",
                )}
              >
                <span aria-hidden className="h-0.5 w-3.5 rounded-full" style={{ background: theme.series[index as 0 | 1 | 2] }} />
                {s.nombre}
              </button>
            );
          })}
        </div>
      ) : null}
      <EChart
        build={build}
        deps={[points, series]}
        height={height + (zoom ? 40 : 0)}
        label={label}
        hidden={hidden}
        axisSelect
        onSelect={
          clickable
            ? (index) => {
                const href = points[index]?.href;
                if (href) router.push(href, { scroll: false });
              }
            : undefined
        }
      />
    </div>
  );
}
