"use client";

import { BarChart, CustomChart, LineChart } from "echarts/charts";
import {
  AriaComponent,
  AxisPointerComponent,
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import type { EChartsCoreOption, EChartsType } from "echarts/core";
import { LabelLayout, UniversalTransition } from "echarts/features";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef } from "react";

import { useTheme } from "@/components/theme-switcher";

import { DARK, LIGHT, type ChartTheme } from "./theme";

echarts.use([
  BarChart,
  LineChart,
  CustomChart,
  GridComponent,
  TooltipComponent,
  AxisPointerComponent,
  DataZoomComponent,
  LegendComponent,
  MarkLineComponent,
  MarkAreaComponent,
  MarkPointComponent,
  AriaComponent,
  LabelLayout,
  UniversalTransition,
  CanvasRenderer,
]);

/** Tema de las gráficas según el fondo elegido. Claro y cielo comparten tarjetas blancas. */
export function useChartTheme(): ChartTheme {
  return useTheme() === "oscuro" ? DARK : LIGHT;
}

/** Sin animación para quien ha pedido menos movimiento en su sistema. */
function motion(): { animation?: false } {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? { animation: false } : {};
}

export type ChartContext = { theme: ChartTheme; fontFamily: string; width: number };

type Props = {
  /** Construye la opción. Recibe el tema y el ancho para adaptar etiquetas en móvil. */
  build: (context: ChartContext) => EChartsCoreOption;
  /** Cambia cuando cambian los datos: la gráfica se actualiza con transición. */
  deps: unknown;
  height: number;
  label: string;
  className?: string;
  /** Las gráficas del mismo grupo comparten el cursor: al señalar un mes se marca en todas. */
  group?: string;
  /** Clic en una marca: índice del dato y de la serie. Lo usan el filtro cruzado y el detalle. */
  onSelect?: (dataIndex: number, seriesIndex: number) => void;
  /** En gráficas de líneas: el clic vale en toda la columna del periodo, no solo sobre el punto. */
  axisSelect?: boolean;
  /** Series ocultas desde la leyenda, por nombre. */
  hidden?: readonly string[];
};

/** Gráfica de ECharts que se adapta al contenedor, al tema y a los cambios de datos. */
export function EChart({ build, deps, height, label, className, group, onSelect, axisSelect, hidden }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const buildRef = useRef(build);
  const selectRef = useRef(onSelect);
  const hiddenRef = useRef(hidden);
  const theme = useChartTheme();

  useEffect(() => {
    buildRef.current = build;
    selectRef.current = onSelect;
    hiddenRef.current = hidden;
  });

  const applyHidden = (instance: EChartsType) => {
    const names = hiddenRef.current;
    if (!names) return;
    const option = instance.getOption() as { series?: { name?: string }[] };
    for (const series of option.series ?? []) {
      if (!series.name) continue;
      instance.dispatchAction({
        type: names.includes(series.name) ? "legendUnSelect" : "legendSelect",
        name: series.name,
      });
    }
  };

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const instance = echarts.init(node, undefined, { renderer: "canvas" });
    chart.current = instance;
    if (group) {
      instance.group = group;
      echarts.connect(group);
    }
    const columnAt = (x: number, y: number): number | null => {
      if (!instance.containPixel("grid", [x, y])) return null;
      const point = instance.convertFromPixel({ seriesIndex: 0 }, [x, y]) as number[] | undefined;
      return point && Number.isFinite(point[0]) ? Math.round(point[0] as number) : null;
    };
    if (axisSelect) {
      instance.getZr().on("click", (event) => {
        const index = columnAt(event.offsetX, event.offsetY);
        if (index !== null) selectRef.current?.(index, 0);
      });
    } else {
      instance.on("click", (params) => {
        if (typeof params.dataIndex === "number") {
          selectRef.current?.(params.dataIndex, params.seriesIndex ?? 0);
        }
      });
    }
    instance.getZr().on("mousemove", (event) => {
      // Mano solo donde un clic hace algo.
      const active = axisSelect ? columnAt(event.offsetX, event.offsetY) !== null : Boolean(event.target);
      instance.getZr().setCursorStyle(selectRef.current && active ? "pointer" : "default");
    });
    let lastWidth = 0;
    const draw = () => {
      const width = node.clientWidth;
      const fontFamily = getComputedStyle(document.body).fontFamily;
      instance.setOption({ ...buildRef.current({ theme, fontFamily, width }), ...motion() }, { notMerge: true });
      applyHidden(instance);
      lastWidth = width;
    };
    draw();
    const observer = new ResizeObserver(() => {
      instance.resize();
      // Al cruzar el ancho de móvil cambian etiquetas y márgenes.
      if (node.clientWidth < 560 !== lastWidth < 560) draw();
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      instance.dispose();
      chart.current = null;
    };
  }, [theme, group, axisSelect]);

  useEffect(() => {
    const node = element.current;
    const instance = chart.current;
    if (!node || !instance) return;
    const fontFamily = getComputedStyle(document.body).fontFamily;
    instance.setOption(
      { ...buildRef.current({ theme, fontFamily, width: node.clientWidth }), ...motion() },
      { replaceMerge: ["series"] },
    );
    applyHidden(instance);
    // `theme` ya redibuja en el efecto anterior.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps, hidden]);

  return (
    <div
      ref={element}
      role="img"
      aria-label={label}
      className={className}
      style={{ height, width: "100%" }}
    />
  );
}
