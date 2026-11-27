"use client";

import { BarChart, BoxplotChart, CustomChart, HeatmapChart, LineChart } from "echarts/charts";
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
  VisualMapComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import type { EChartsCoreOption, EChartsType } from "echarts/core";
import { LabelLayout, UniversalTransition } from "echarts/features";
import { CanvasRenderer } from "echarts/renderers";
import { useEffect, useRef, useState } from "react";

import { useTheme } from "@/components/theme-switcher";
import { cn } from "@/lib/utils";

import { DARK, LIGHT, type ChartTheme } from "./theme";

echarts.use([
  BarChart,
  BoxplotChart,
  HeatmapChart,
  LineChart,
  CustomChart,
  VisualMapComponent,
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

/** Evento que obliga a dibujar todas las gráficas de la página. */
export const DRAW_ALL_EVENT = "sentidino:dibujar-graficas";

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

  // Una gráfica no se dibuja hasta que está a punto de verse: las de abajo no frenan la carga.
  const [visible, setVisible] = useState(false);
  // Hasta el primer dibujo se ve una superficie de carga, no un hueco en blanco.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const node = element.current;
    if (!node || visible) return;
    const show = () => setVisible(true);
    // Cada gráfica se dibuja en su propio hueco libre, para no bloquear la página de golpe.
    const whenIdle = () => {
      if ("requestIdleCallback" in window) window.requestIdleCallback(show, { timeout: 400 });
      else setTimeout(show, 0);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) whenIdle();
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(node);
    // Al imprimir o exportar a PDF hacen falta todas, también las que no se han visto.
    window.addEventListener("beforeprint", show);
    window.addEventListener(DRAW_ALL_EVENT, show);
    return () => {
      observer.disconnect();
      window.removeEventListener("beforeprint", show);
      window.removeEventListener(DRAW_ALL_EVENT, show);
    };
  }, [visible]);

  useEffect(() => {
    const node = element.current;
    if (!node || !visible) return;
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
    setDrawn(true);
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
  }, [theme, group, axisSelect, visible]);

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
    <div className={cn("relative", className)} style={{ height, width: "100%" }}>
      {drawn ? null : <div aria-hidden className="absolute inset-0 animate-pulse rounded-lg bg-muted/60" />}
      <div ref={element} role="img" aria-label={label} className="absolute inset-0" />
    </div>
  );
}
