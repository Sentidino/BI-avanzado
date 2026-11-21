"use client";

import { BarChart, CustomChart, LineChart } from "echarts/charts";
import {
  AriaComponent,
  AxisPointerComponent,
  GridComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import type { EChartsCoreOption, EChartsType } from "echarts/core";
import { LabelLayout, UniversalTransition } from "echarts/features";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { DARK, LIGHT, type ChartTheme } from "./theme";

echarts.use([
  BarChart,
  LineChart,
  CustomChart,
  GridComponent,
  TooltipComponent,
  AxisPointerComponent,
  MarkLineComponent,
  MarkAreaComponent,
  MarkPointComponent,
  AriaComponent,
  LabelLayout,
  UniversalTransition,
  CanvasRenderer,
]);

const QUERY = "(prefers-color-scheme: dark)";

function subscribe(callback: () => void) {
  const media = window.matchMedia(QUERY);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}

/** Tema de las gráficas según el modo claro u oscuro del sistema. */
export function useChartTheme(): ChartTheme {
  const dark = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(QUERY).matches,
    () => false,
  );
  return dark ? DARK : LIGHT;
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
};

/** Gráfica de ECharts que se adapta al contenedor, al tema y a los cambios de datos. */
export function EChart({ build, deps, height, label, className, group }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const buildRef = useRef(build);
  const theme = useChartTheme();

  useEffect(() => {
    buildRef.current = build;
  });

  useEffect(() => {
    const node = element.current;
    if (!node) return;
    const instance = echarts.init(node, undefined, { renderer: "canvas" });
    chart.current = instance;
    if (group) {
      instance.group = group;
      echarts.connect(group);
    }
    let lastWidth = 0;
    const draw = () => {
      const width = node.clientWidth;
      const fontFamily = getComputedStyle(document.body).fontFamily;
      instance.setOption(buildRef.current({ theme, fontFamily, width }), { notMerge: true });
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
  }, [theme, group]);

  useEffect(() => {
    const node = element.current;
    const instance = chart.current;
    if (!node || !instance) return;
    const fontFamily = getComputedStyle(document.body).fontFamily;
    instance.setOption(buildRef.current({ theme, fontFamily, width: node.clientWidth }), {
      replaceMerge: ["series"],
    });
    // `theme` ya redibuja en el efecto anterior.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps]);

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
