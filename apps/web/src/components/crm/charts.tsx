"use client";

import { baseOption, categoryAxis, tooltipHtml, valueAxis } from "@/components/charts/theme";
import { EChart } from "@/components/charts/echart";
import { formatEuros, formatEurosCompact, formatInteger, formatPercent } from "@/lib/format";

/** Importe que llega como texto del motor; solo aquí, para dibujar, pasa a número. */
const amount = (value: string | null | undefined): number | null => (value === null || value === undefined ? null : Number(value));

export type ForecastBar = { nombre: string; contratado: string | null; ponderado: string | null; objetivo: string | null; cobertura: string | null };

/**
 * Previsión por ventana: lo contratado y la cartera ponderada apilados, y el objetivo como un
 * contorno discontinuo. Sin objetivo comparable, no se dibuja contorno: no se inventa una meta.
 */
export function ForecastChart({ windows }: { windows: ForecastBar[] }) {
  const withTarget = windows.some((w) => w.objetivo !== null);
  return (
    <EChart
      height={300}
      deps={windows}
      label={`Previsión por ventana: ${windows.map((w) => `${w.nombre}, contratado ${w.contratado ?? "sin dato"} y cartera ponderada ${w.ponderado ?? "sin dato"}`).join("; ")}.`}
      build={({ theme, fontFamily, width }) => ({
        ...baseOption(theme, fontFamily),
        grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
        legend: {
          top: 0,
          left: 0,
          icon: "roundRect",
          itemWidth: 12,
          itemHeight: 8,
          textStyle: { color: theme.inkSecondary, fontSize: 12 },
          data: withTarget ? ["Contratado", "Cartera ponderada", "Objetivo"] : ["Contratado", "Cartera ponderada"],
        },
        tooltip: {
          ...baseOption(theme, fontFamily).tooltip,
          trigger: "axis",
          axisPointer: { type: "shadow", shadowStyle: { color: theme.dark ? "rgba(255,255,255,0.04)" : "rgba(15,23,41,0.04)" } },
          formatter: (params: { dataIndex: number }[]) => {
            const w = windows[params[0]?.dataIndex ?? 0]!;
            const money = (v: string | null) => (v === null ? "No evaluable" : formatEuros(v));
            return tooltipHtml(
              theme,
              w.nombre,
              [
                { color: theme.series[0], label: "Contratado", value: money(w.contratado) },
                { color: theme.ramp[0], label: "Cartera ponderada", value: money(w.ponderado) },
                { color: theme.ink, label: "Objetivo", value: money(w.objetivo), dashed: true },
                { label: "Cobertura", value: w.cobertura === null ? "No evaluable" : formatPercent(Number(w.cobertura) * 100), strong: true },
              ],
            );
          },
        },
        xAxis: {
          ...categoryAxis(theme),
          // En móvil, nombres cortos y todos visibles: «Mes», «Trimestre», «90 días», «180 días».
          axisLabel: { ...categoryAxis(theme).axisLabel, interval: 0 },
          data: windows.map((w) => (width < 560 ? w.nombre.replace(/^Próximos /, "").replace(/^Este /, "").replace(/^\w/, (c) => c.toUpperCase()) : w.nombre)),
        },
        yAxis: valueAxis(theme, (v) => formatEurosCompact(v)),
        series: [
          { name: "Contratado", type: "bar", stack: "prevision", barMaxWidth: 56, itemStyle: { color: theme.series[0] }, data: windows.map((w) => amount(w.contratado) ?? 0) },
          {
            name: "Cartera ponderada",
            type: "bar",
            stack: "prevision",
            barMaxWidth: 56,
            itemStyle: { color: theme.ramp[0], borderRadius: [4, 4, 0, 0] },
            data: windows.map((w) => amount(w.ponderado) ?? 0),
          },
          ...(withTarget ? [{
            name: "Objetivo",
            type: "bar",
            barGap: "-100%",
            barMaxWidth: 56,
            z: 3,
            itemStyle: { color: "transparent", borderColor: theme.ink, borderWidth: 1.5, borderType: "dashed" },
            emphasis: { disabled: true },
            data: windows.map((w) => amount(w.objetivo) ?? "-"),
          }] : []),
        ],
      })}
    />
  );
}

export type StageBar = { nombre: string; real: number };

/**
 * Hitos del embudo en el periodo. Barras horizontales, no un embudo: cada hito se cuenta por su
 * propia fecha y no son la misma cohorte, así que no se sugiere una conversión entre ellos.
 */
export function StageChart({ stages }: { stages: StageBar[] }) {
  const rows = [...stages].reverse();
  return (
    <EChart
      height={Math.max(180, rows.length * 44 + 24)}
      deps={stages}
      label={`Hitos del periodo: ${stages.map((s) => `${s.nombre} ${s.real}`).join(", ")}.`}
      build={({ theme, fontFamily }) => ({
        ...baseOption(theme, fontFamily),
        grid: { left: 8, right: 48, top: 8, bottom: 8, containLabel: true },
        tooltip: { show: false },
        xAxis: { ...valueAxis(theme, (v) => formatInteger(v)), minInterval: 1 },
        yAxis: { ...categoryAxis(theme), data: rows.map((s) => s.nombre), axisLine: { show: false } },
        series: [
          {
            type: "bar",
            barMaxWidth: 22,
            itemStyle: { color: theme.series[0], borderRadius: [0, 4, 4, 0] },
            label: { show: true, position: "right", color: theme.ink, fontWeight: 600, formatter: (p: { value: number }) => formatInteger(p.value) },
            data: rows.map((s) => s.real),
          },
        ],
      })}
    />
  );
}

export type SellerBar = { comercial: string; contratado: string | null; sin_oportunidad: string | null };

/** Contratado por comercial, de más a menos, separando lo vendido sin oportunidad en el CRM. */
export function SellerChart({ rows }: { rows: SellerBar[] }) {
  const sorted = [...rows].sort((a, b) => (amount(a.contratado) ?? 0) - (amount(b.contratado) ?? 0));
  return (
    <EChart
      height={Math.max(160, sorted.length * 40 + 56)}
      deps={rows}
      label={`Contratado por comercial: ${rows.map((r) => `${r.comercial} ${r.contratado ?? "sin dato"}`).join(", ")}.`}
      build={({ theme, fontFamily }) => ({
        ...baseOption(theme, fontFamily),
        grid: { left: 8, right: 88, top: 32, bottom: 8, containLabel: true },
        legend: {
          top: 0,
          left: 0,
          icon: "roundRect",
          itemWidth: 12,
          itemHeight: 8,
          textStyle: { color: theme.inkSecondary, fontSize: 12 },
        },
        tooltip: {
          ...baseOption(theme, fontFamily).tooltip,
          trigger: "axis",
          axisPointer: { type: "shadow", shadowStyle: { color: theme.dark ? "rgba(255,255,255,0.04)" : "rgba(15,23,41,0.04)" } },
          formatter: (params: { dataIndex: number }[]) => {
            const r = sorted[params[0]?.dataIndex ?? 0]!;
            return tooltipHtml(theme, r.comercial, [
              { color: theme.series[0], label: "Con oportunidad", value: formatEuros(String((amount(r.contratado) ?? 0) - (amount(r.sin_oportunidad) ?? 0))) },
              { color: theme.ramp[0], label: "Sin oportunidad", value: formatEuros(r.sin_oportunidad ?? "0") },
              { label: "Contratado", value: r.contratado === null ? "No evaluable" : formatEuros(r.contratado), strong: true },
            ]);
          },
        },
        xAxis: valueAxis(theme, (v) => formatEurosCompact(v)),
        yAxis: { ...categoryAxis(theme), data: sorted.map((r) => r.comercial), axisLine: { show: false } },
        series: [
          {
            name: "Con oportunidad",
            type: "bar",
            stack: "c",
            barMaxWidth: 22,
            itemStyle: { color: theme.series[0] },
            data: sorted.map((r) => (amount(r.contratado) ?? 0) - (amount(r.sin_oportunidad) ?? 0)),
          },
          {
            name: "Sin oportunidad",
            type: "bar",
            stack: "c",
            barMaxWidth: 22,
            itemStyle: { color: theme.ramp[0], borderRadius: [0, 4, 4, 0] },
            label: {
              show: true,
              position: "right",
              color: theme.ink,
              fontWeight: 600,
              formatter: (p: { dataIndex: number }) => formatEuros(sorted[p.dataIndex]!.contratado ?? "0"),
            },
            data: sorted.map((r) => amount(r.sin_oportunidad) ?? 0),
          },
        ],
      })}
    />
  );
}
