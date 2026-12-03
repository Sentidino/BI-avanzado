"use client";

import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { EChart } from "@/components/charts/echart";
import { formatEuros, formatInteger } from "@/lib/format";

export type FlowPoint = { etiqueta: string; desde: string; hasta: string; altas: number; bajas: number; altas_mensual: string; bajas_mensual: string };

const legend = (textColor: string) => ({ top: 0, left: 0, icon: "roundRect", itemWidth: 12, itemHeight: 8, textStyle: { color: textColor, fontSize: 12 } });
const many = (n: number, one: string, other: string) => `${formatInteger(n)} ${n === 1 ? one : other}`;

/**
 * Altas y bajas de suscripciones por semana o por mes, en número de contratos y en el mismo eje:
 * las dos barras se comparan directamente. El ingreso mensual va en el tooltip y en la tabla.
 */
export function SubscriptionFlowChart({ points, grain }: { points: FlowPoint[]; grain: "semana" | "mes" }) {
  return (
    <EChart
      height={280}
      deps={points}
      label={`Altas y bajas de suscripciones por ${grain}: ${points.map((p) => `${p.etiqueta}, ${many(p.altas, "alta", "altas")} y ${many(p.bajas, "baja", "bajas")}`).join("; ")}.`}
      build={({ theme, fontFamily }) => ({
        ...baseOption(theme, fontFamily),
        grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
        legend: { ...legend(theme.inkSecondary), data: ["Altas", "Bajas"] },
        tooltip: {
          ...baseOption(theme, fontFamily).tooltip,
          trigger: "axis",
          axisPointer: { type: "shadow", shadowStyle: { color: theme.dark ? "rgba(255,255,255,0.04)" : "rgba(15,23,41,0.04)" } },
          formatter: (params: { dataIndex: number }[]) => {
            const p = points[params[0]?.dataIndex ?? 0]!;
            const title = grain === "semana" ? `Semana del ${p.etiqueta}` : p.etiqueta;
            return tooltipHtml(theme, title, [
              { color: theme.positive, label: many(p.altas, "alta", "altas"), value: `${formatEuros(p.altas_mensual)}/mes` },
              { color: theme.negative, label: many(p.bajas, "baja", "bajas"), value: `${formatEuros(p.bajas_mensual)}/mes` },
            ]);
          },
        },
        xAxis: { ...categoryAxis(theme), data: points.map((p) => p.etiqueta) },
        yAxis: { ...valueAxis(theme, (v) => formatInteger(v)), minInterval: 1 },
        series: [
          { name: "Altas", type: "bar", barMaxWidth: 22, itemStyle: { color: theme.positive, borderRadius: [4, 4, 0, 0] }, data: points.map((p) => p.altas) },
          { name: "Bajas", type: "bar", barMaxWidth: 22, itemStyle: { color: theme.negative, borderRadius: [4, 4, 0, 0] }, data: points.map((p) => p.bajas) },
        ],
      })}
    />
  );
}

export type InstallBar = { producto: string; pedidos: number; clientes: number; importe: string };

/** Pedidos con cada producto de instalación, de más a menos. */
export function InstallationsChart({ rows }: { rows: InstallBar[] }) {
  const sorted = [...rows].sort((a, b) => a.pedidos - b.pedidos);
  return (
    <EChart
      height={Math.max(160, sorted.length * 36 + 40)}
      deps={rows}
      label={`Pedidos con instalación por producto: ${rows.map((r) => `${r.producto}, ${many(r.pedidos, "pedido", "pedidos")}`).join("; ")}.`}
      build={({ theme, fontFamily }) => ({
        ...baseOption(theme, fontFamily),
        grid: { left: 8, right: 48, top: 8, bottom: 8, containLabel: true },
        tooltip: {
          ...baseOption(theme, fontFamily).tooltip,
          trigger: "axis",
          axisPointer: { type: "shadow", shadowStyle: { color: theme.dark ? "rgba(255,255,255,0.04)" : "rgba(15,23,41,0.04)" } },
          formatter: (params: { dataIndex: number }[]) => {
            const r = sorted[params[0]?.dataIndex ?? 0]!;
            return tooltipHtml(theme, r.producto, [
              { color: theme.series[0], label: "Pedidos", value: formatInteger(r.pedidos), strong: true },
              { label: "Clientes", value: formatInteger(r.clientes) },
              { label: "Importe sin IVA", value: formatEuros(r.importe) },
            ]);
          },
        },
        xAxis: { ...valueAxis(theme, (v) => formatInteger(v)), minInterval: 1 },
        yAxis: { ...categoryAxis(theme), data: sorted.map((r) => r.producto), axisLine: { show: false } },
        series: [
          {
            name: "Pedidos",
            type: "bar",
            barMaxWidth: 20,
            itemStyle: { color: theme.series[0], borderRadius: [0, 4, 4, 0] },
            label: { show: true, position: "right", color: theme.ink, fontWeight: 600, formatter: (p: { value: number }) => formatInteger(p.value) },
            data: sorted.map((r) => r.pedidos),
          },
        ],
      })}
    />
  );
}
