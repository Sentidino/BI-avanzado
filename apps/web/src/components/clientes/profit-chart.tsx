"use client";

import { useRouter } from "next/navigation";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { EChart, useChartTheme, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { formatEurosCompact, formatEurosExact, formatPercent } from "@/lib/format";

export type ProfitRow = {
  id: number;
  nombre: string;
  suscripciones: string;
  resto: string;
  /** Coste de ventas vinculado a sus productos; null si no hay (no se dibuja: no es un cero). */
  costeProducto: string | null;
  /** Costes de sus proyectos (cuentas analíticas del cliente); null si no tiene proyectos con costes. */
  costeProyectos: string | null;
  /** Suma de los dos, o null si no es evaluable. */
  coste: string | null;
  proyectos: string[];
  margen: string | null;
  margenPct: string | null;
};

/**
 * Ventas frente a compras y gastos vinculados, cliente a cliente y en el mismo eje: la distancia
 * entre las dos barras es el margen. Las ventas se apilan en suscripción y venta puntual. Los
 * importes llegan del motor; aquí solo se convierten a número para dibujar.
 */
export function ClientProfitChart({ rows, title, description }: { rows: ProfitRow[]; title: string; description: string }) {
  const router = useRouter();
  const theme = useChartTheme();
  const [sales, cost, subscription, projects] = [theme.series[0], theme.series[1], theme.series[2], theme.ramp[3]];
  const build = ({ theme: t, fontFamily, width }: ChartContext) => ({
    ...baseOption(t, fontFamily),
    grid: { left: 8, right: 24, top: 4, bottom: 0, containLabel: true },
    tooltip: {
      ...baseOption(t, fontFamily).tooltip,
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (params: { dataIndex: number }[]) => {
        const row = rows[params[0]?.dataIndex ?? -1];
        if (!row) return "";
        const total = Number(row.suscripciones) + Number(row.resto);
        return tooltipHtml(
          t,
          row.nombre,
          [
            { color: t.series[0], label: "Ventas", value: formatEurosExact(total), strong: true },
            { color: t.series[2], label: "  de ellas, suscripciones", value: formatEurosExact(row.suscripciones) },
            { color: t.series[1], label: "Compras y gastos", value: row.coste === null ? "No evaluable" : formatEurosExact(row.coste), strong: true },
            ...(row.coste === null ? [] : [{ label: "  de sus productos", value: formatEurosExact(row.costeProducto ?? "0") }, { label: `  de sus proyectos${row.proyectos.length > 1 ? ` (${row.proyectos.length})` : ""}`, value: formatEurosExact(row.costeProyectos ?? "0") }]),
            { label: "Margen", value: row.margen === null ? "No evaluable" : `${formatEurosExact(row.margen)}${row.margenPct === null ? "" : ` (${formatPercent(row.margenPct)})`}`, strong: true },
          ],
          "Clic para abrir la ficha del cliente.",
        );
      },
    },
    xAxis: { ...valueAxis(t, formatEurosCompact), splitNumber: 4 },
    yAxis: {
      ...categoryAxis(t),
      inverse: true,
      data: rows.map((row) => row.nombre),
      axisLine: { show: false },
      axisLabel: { color: t.inkSecondary, fontSize: 12.5, width: width < 560 ? 110 : 170, overflow: "truncate", margin: 10 },
    },
    series: [
      { id: "suscripciones", name: "Ventas por suscripción", type: "bar", stack: "ventas", barMaxWidth: 14, itemStyle: { color: t.series[2], borderColor: t.surface, borderWidth: 1 }, data: rows.map((row) => Number(row.suscripciones)) },
      { id: "resto", name: "Venta puntual", type: "bar", stack: "ventas", barMaxWidth: 14, itemStyle: { color: t.series[0], borderColor: t.surface, borderWidth: 1, borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => Number(row.resto)) },
      { id: "coste-producto", name: "Coste de ventas de sus productos", type: "bar", stack: "coste", barMaxWidth: 14, barGap: "20%", itemStyle: { color: t.series[1], borderColor: t.surface, borderWidth: 1 }, data: rows.map((row) => (row.coste === null ? null : Number(row.costeProducto ?? 0))) },
      { id: "coste-proyectos", name: "Costes de sus proyectos", type: "bar", stack: "coste", barMaxWidth: 14, itemStyle: { color: t.ramp[3], borderColor: t.surface, borderWidth: 1, borderRadius: [0, 4, 4, 0] }, data: rows.map((row) => (row.coste === null ? null : Number(row.costeProyectos ?? 0))) },
    ],
  });
  return (
    <ChartCard
      title={title}
      description={description}
      legend={
        <>
          <LegendItem color={subscription} label="Ventas por suscripción" />
          <LegendItem color={sales} label="Venta puntual" />
          <LegendItem color={cost} label="Coste de ventas de sus productos" />
          <LegendItem color={projects} label="Costes de sus proyectos" />
        </>
      }
      table={{
        columns: ["Cliente", "Ventas", "De ellas, suscripciones", "Compras y gastos", "De sus proyectos", "Margen", "Margen %"],
        rows: rows.map((row) => [
          row.nombre,
          formatEurosExact(Number(row.suscripciones) + Number(row.resto)),
          formatEurosExact(row.suscripciones),
          row.coste === null ? null : formatEurosExact(row.coste),
          row.costeProyectos === null ? null : formatEurosExact(row.costeProyectos),
          row.margen === null ? null : formatEurosExact(row.margen),
          row.margenPct === null ? null : formatPercent(row.margenPct),
        ]),
        links: rows.map((row) => `/clientes/${row.id}`),
      }}
    >
      <EChart
        build={build}
        deps={rows}
        height={Math.max(140, rows.length * 46 + 28)}
        label={title}
        onSelect={(index) => {
          const row = rows[index];
          if (row) router.push(`/clientes/${row.id}`);
        }}
      />
    </ChartCard>
  );
}
