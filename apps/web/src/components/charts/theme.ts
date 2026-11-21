/**
 * Colores de las gráficas. Cada color tiene un trabajo y no se reutiliza para otro:
 *  - series: identidad (qué escenario o qué serie es), en orden fijo;
 *  - positive/negative: signo (aporta o consume caja);
 *  - total: subtotales y totales, en tinta neutra;
 *  - status: estado (crítico, aviso…), siempre junto a un icono y un texto.
 * Los tonos de claro y oscuro se eligen por separado y se validan contra su fondo.
 */
export type ChartTheme = {
  dark: boolean;
  surface: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  grid: string;
  axis: string;
  series: [string, string, string];
  positive: string;
  negative: string;
  total: string;
  /** Rampa ordinal de un solo tono, de menos a más intenso. */
  ramp: [string, string, string, string];
  neutralFill: string;
  dangerTint: string;
  tooltipBg: string;
  tooltipBorder: string;
};

export const LIGHT: ChartTheme = {
  dark: false,
  surface: "#ffffff",
  ink: "#0f1729",
  inkSecondary: "#4b5263",
  inkMuted: "#7d8494",
  grid: "#e6e8ee",
  axis: "#c3c7d1",
  series: ["#2a78d6", "#eb6834", "#1baf7a"],
  positive: "#2a78d6",
  negative: "#e34948",
  total: "#3d4557",
  ramp: ["#86b6ef", "#5598e7", "#256abf", "#104281"],
  neutralFill: "#aab0bd",
  dangerTint: "rgba(208, 59, 59, 0.07)",
  tooltipBg: "#ffffff",
  tooltipBorder: "#dfe2ea",
};

export const DARK: ChartTheme = {
  dark: true,
  surface: "#161a22",
  ink: "#eef0f4",
  inkSecondary: "#c0c5d0",
  inkMuted: "#8b92a1",
  grid: "#272c37",
  axis: "#3a404d",
  series: ["#3987e5", "#d95926", "#199e70"],
  positive: "#3987e5",
  negative: "#e66767",
  total: "#aeb5c4",
  ramp: ["#184f95", "#256abf", "#5598e7", "#9ec5f4"],
  neutralFill: "#5d6474",
  dangerTint: "rgba(230, 103, 103, 0.10)",
  tooltipBg: "#1e232d",
  tooltipBorder: "#343a47",
};

/** Texto que llega de Odoo (nombres de clientes) y acaba en HTML de un tooltip. */
export function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

type TooltipRow = { color?: string; label: string; value: string; strong?: boolean; dashed?: boolean };

/** Tooltip común: título, filas con su marca de color y cifras alineadas. */
export function tooltipHtml(theme: ChartTheme, title: string, rows: TooltipRow[], note?: string): string {
  const body = rows
    .map((row) => {
      const mark = row.color
        ? `<span style="display:inline-block;width:10px;height:${row.dashed ? 2 : 10}px;border-radius:2px;background:${row.color};margin-right:8px;vertical-align:middle"></span>`
        : "";
      return `<div style="display:flex;justify-content:space-between;gap:24px;align-items:baseline;line-height:1.7">
        <span style="color:${theme.inkSecondary}">${mark}${esc(row.label)}</span>
        <span style="font-variant-numeric:tabular-nums;font-weight:${row.strong ? 600 : 500};color:${theme.ink}">${esc(row.value)}</span>
      </div>`;
    })
    .join("");
  const foot = note
    ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${theme.tooltipBorder};color:${theme.inkMuted};max-width:260px;white-space:normal">${esc(note)}</div>`
    : "";
  return `<div style="font-size:12.5px;min-width:180px">
    <div style="font-weight:600;color:${theme.ink};margin-bottom:4px">${esc(title)}</div>${body}${foot}</div>`;
}

/** Estilo base compartido por todas las gráficas. */
export function baseOption(theme: ChartTheme, fontFamily: string) {
  return {
    backgroundColor: "transparent",
    textStyle: { fontFamily, color: theme.inkSecondary },
    animationDuration: 450,
    animationDurationUpdate: 350,
    animationEasing: "cubicOut" as const,
    tooltip: {
      backgroundColor: theme.tooltipBg,
      borderColor: theme.tooltipBorder,
      borderWidth: 1,
      padding: [10, 12],
      textStyle: { color: theme.ink, fontFamily, fontSize: 12.5 },
      extraCssText: "border-radius:10px;box-shadow:0 1px 2px rgb(0 0 0 / 0.06),0 8px 24px rgb(0 0 0 / 0.12);",
      confine: true,
    },
  };
}

export function categoryAxis(theme: ChartTheme) {
  return {
    type: "category" as const,
    axisLine: { lineStyle: { color: theme.axis } },
    axisTick: { show: false },
    axisLabel: { color: theme.inkMuted, fontSize: 12, margin: 12 },
  };
}

export function valueAxis(theme: ChartTheme, formatter: (value: number) => string) {
  return {
    type: "value" as const,
    axisLine: { show: false },
    axisTick: { show: false },
    splitNumber: 4,
    splitLine: { lineStyle: { color: theme.grid, width: 1 } },
    axisLabel: { color: theme.inkMuted, fontSize: 12, formatter },
  };
}
