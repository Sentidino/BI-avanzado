"use client";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { EChart, useChartTheme, type ChartContext } from "@/components/charts/echart";
import { baseOption, categoryAxis, tooltipHtml, type ChartTheme } from "@/components/charts/theme";
import { DATA_NEED_LABELS, DATA_NEEDS, type DataNeed } from "@/lib/bi-plus-labels";
import { formatInteger } from "@/lib/format";

export type FamilyNeeds = { id: string; nombre: string; datos: Partial<Record<DataNeed, number>> };

/** Rampa ordinal de un solo tono: de «se calcula ya» a «hace falta un documento externo». */
function colors(theme: ChartTheme): Record<DataNeed, string> {
  return { disponibles: theme.ramp[3], parciales: theme.ramp[1], sincronizar: theme.ramp[0], externos: theme.neutralFill };
}

/** Controles por familia según los datos que necesitan. Recuentos, no importes. */
export function DataNeedsChart({ families }: { families: FamilyNeeds[] }) {
  const theme = useChartTheme();
  const palette = colors(theme);
  const count = (family: FamilyNeeds, need: DataNeed) => family.datos[need] ?? 0;
  const build = ({ theme, fontFamily }: ChartContext) => {
    const tones = colors(theme);
    return {
      ...baseOption(theme, fontFamily),
      grid: { left: 8, right: 16, top: 4, bottom: 0, containLabel: true },
      tooltip: {
        ...baseOption(theme, fontFamily).tooltip,
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params: { dataIndex: number }[]) => {
          const family = families[params[0]?.dataIndex ?? -1];
          if (!family) return "";
          return tooltipHtml(
            theme,
            family.nombre,
            DATA_NEEDS.map((need) => ({ color: tones[need], label: DATA_NEED_LABELS[need], value: formatInteger(count(family, need)) })),
          );
        },
      },
      xAxis: { type: "value", show: false, max: "dataMax" },
      yAxis: {
        ...categoryAxis(theme),
        inverse: true,
        data: families.map((family) => family.nombre),
        axisLine: { show: false },
        axisLabel: { color: theme.inkSecondary, fontSize: 12.5, width: 150, overflow: "truncate", margin: 10 },
      },
      series: DATA_NEEDS.map((need) => ({
        id: need,
        name: DATA_NEED_LABELS[need],
        type: "bar",
        stack: "controles",
        barMaxWidth: 18,
        barCategoryGap: "42%",
        // Separación de 2 px entre tramos, del color de la superficie.
        itemStyle: { color: tones[need], borderColor: theme.surface, borderWidth: 1 },
        data: families.map((family) => count(family, need)),
      })),
    };
  };
  return (
    <ChartCard
      title="Qué datos necesita cada familia de controles"
      description="Número de controles. Se ejecutarán por familias, empezando por las que tienen los datos disponibles."
      legend={
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {DATA_NEEDS.map((need) => (
            <LegendItem key={need} color={palette[need]} label={DATA_NEED_LABELS[need]} />
          ))}
        </div>
      }
      table={{
        columns: ["Familia", ...DATA_NEEDS.map((need) => DATA_NEED_LABELS[need])],
        rows: families.map((family) => [family.nombre, ...DATA_NEEDS.map((need) => formatInteger(count(family, need)))]),
      }}
    >
      <EChart build={build} deps={families} height={families.length * 34 + 8} label="Controles por familia según los datos que necesitan" />
    </ChartCard>
  );
}
