/**
 * Paquete de resultados de una ejecución de «Análisis financiero II», tal como lo devuelve el
 * motor. Sin acceso a datos: valida la forma y prepara lo que se dibuja. Los valores llegan como
 * texto decimal y solo pasan a número al dibujar; lo desconocido es null, nunca cero.
 */
import { z } from "zod";

const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const id = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/);

export const UNITS = ["moneda", "porcentaje", "puntos", "dias", "semanas", "meses", "veces", "unidades"] as const;
export type Unit = (typeof UNITS)[number];

const factSchema = z.object({
  id,
  etiqueta: z.string(),
  valor: decimal.nullable(),
  unidad: z.enum(UNITS),
  naturaleza: z.enum(["observado", "estimado", "declarado"]),
  fecha: z.string().nullable(),
  comparacion: z.object({ etiqueta: z.string(), valor: decimal.nullable(), diferencia: decimal.nullable(), diferencia_pct: decimal.nullable() }).nullable(),
  cobertura: z.string().nullable(),
  evidencias: z.array(id),
});

const seriesSchema = z.object({
  id,
  etiqueta: z.string(),
  grano: z.enum(["dia", "semana", "mes", "anio", "categoria"]),
  eje: z.string(),
  unidad: z.enum(UNITS),
  escenario: z.string().nullable(),
  puntos: z.array(z.object({ x: z.string(), etiqueta: z.string().nullable(), valor: decimal.nullable(), estado: z.enum(["real", "previsto"]) })),
});

const chartSchema = z.object({
  id,
  tipo: z.enum(["lineas", "barras", "cascada", "mapa_de_calor", "tabla"]),
  titulo: z.string(),
  series: z.array(id).min(1),
  umbral: decimal.nullable(),
  umbral_etiqueta: z.string().nullable(),
});

export const packageSchema = z.object({
  run_id: z.string().uuid(),
  plantilla: z.string(),
  version_plantilla: z.string(),
  informe: z.string(),
  estado: z.enum(["ok", "partial", "missing"]),
  perimetro: z.object({ tipo: z.literal("company"), empresa_id: z.number(), empresa: z.string() }),
  corte: z.string(),
  moneda: z.string(),
  sincronizado: z.string(),
  parametros: z.record(z.string(), z.unknown()),
  periodo_comparable: z.object({ desde: z.string(), hasta: z.string() }).nullable(),
  fuentes: z.array(z.string()),
  conciliacion: z.enum(["no_medida", "parcial", "conciliada"]),
  supuestos_version: z.string().nullable(),
  hechos: z.array(factSchema),
  series: z.array(seriesSchema),
  graficas: z.array(chartSchema),
  evidencias: z.array(z.object({ id, tipo: z.string(), etiqueta: z.string(), referencia: z.record(z.string(), z.unknown()) })),
  limitaciones: z.array(z.object({ codigo: z.string(), mensaje: z.string(), afecta: z.array(id), detalle: z.string().nullable() })),
  huella: z.string().length(64),
  creado: z.string(),
});

export type Af2Package = z.infer<typeof packageSchema>;
export type Af2Fact = z.infer<typeof factSchema>;
export type Af2Series = z.infer<typeof seriesSchema>;
export type Af2Chart = z.infer<typeof chartSchema>;

/** Un hecho por su identificador, o undefined si el paquete no lo trae. */
export function fact(pkg: Af2Package, factId: string): Af2Fact | undefined {
  return pkg.hechos.find((item) => item.id === factId);
}

/** Las series de una gráfica, en el orden en que la gráfica las cita. */
export function chartSeries(pkg: Af2Package, chart: Af2Chart): Af2Series[] {
  return chart.series.flatMap((seriesId) => pkg.series.filter((item) => item.id === seriesId));
}

export type ChartRows = { columns: string[]; rows: { x: string; etiqueta: string; valores: (string | null)[] }[] };

/**
 * Los mismos valores de una gráfica, en filas: una por punto y una columna por serie. Los huecos
 * siguen siendo huecos (null): la tabla y la gráfica enseñan exactamente lo mismo.
 */
export function chartRows(pkg: Af2Package, chart: Af2Chart): ChartRows {
  const series = chartSeries(pkg, chart);
  const order: string[] = [];
  const labels = new Map<string, string>();
  for (const item of series) {
    for (const point of item.puntos) {
      if (!labels.has(point.x)) order.push(point.x);
      if (!labels.has(point.x) || point.etiqueta) labels.set(point.x, point.etiqueta ?? labels.get(point.x) ?? point.x);
    }
  }
  const values = series.map((item) => new Map(item.puntos.map((point) => [point.x, point.valor])));
  return {
    columns: [series[0]?.eje ?? "", ...series.map((item) => item.etiqueta)],
    rows: order.map((x) => ({ x, etiqueta: labels.get(x) ?? x, valores: values.map((byX) => byX.get(x) ?? null) })),
  };
}

/** Lo que afecta una limitación, en palabras: las etiquetas de sus hechos, series o gráficas. */
export function affectedLabels(pkg: Af2Package, ids: string[]): string[] {
  const names = new Map<string, string>([...pkg.hechos.map((item) => [item.id, item.etiqueta] as const), ...pkg.series.map((item) => [item.id, item.etiqueta] as const), ...pkg.graficas.map((item) => [item.id, item.titulo] as const)]);
  return ids.flatMap((item) => names.get(item) ?? []);
}

/** Análisis que ya tienen pantalla, con la gráfica y los hechos que los resumen en una tarjeta. */
export const ANALYSES = {
  weekly_liquidity: {
    informe: "I05",
    href: "/analisis-financiero/tesoreria",
    titulo: "Tesorería a 13 semanas",
    pregunta: "¿Cuándo podría faltar dinero?",
    grafica: "headroom_by_week",
    hechos: ["caja_utilizable", "holgura_hoy", "base_min", "base_brecha"],
    /** Hecho que acompaña a otro como detalle: la semana en la que ocurre. */
    detalle: { base_min: "base_argmin" } as Record<string, string>,
  },
  monthly_net_result: {
    informe: "I01",
    href: "/analisis-financiero/salud",
    titulo: "Salud de mi empresa",
    pregunta: "¿Cómo va mi empresa?",
    grafica: "net_result_by_month",
    hechos: ["resultado_neto_ultimo_cierre", "flujo_caja_libre_12m", "base_min"],
    detalle: { base_min: "base_argmin" } as Record<string, string>,
  },
} as const;

export type AnalysisTemplate = keyof typeof ANALYSES;

export const isAnalysis = (template: string): template is AnalysisTemplate => template in ANALYSES;

/** La gráfica que resume un análisis; si el paquete no la trae (salida parcial), la primera que haya. */
export function mainChart(pkg: Af2Package): Af2Chart | undefined {
  const wanted = isAnalysis(pkg.plantilla) ? ANALYSES[pkg.plantilla].grafica : null;
  return pkg.graficas.find((chart) => chart.id === wanted) ?? pkg.graficas[0];
}

/** Los hechos que resumen un análisis, en su orden. Los que el paquete no trae, no se inventan. */
export function keyFacts(pkg: Af2Package): { fact: Af2Fact; detail: Af2Fact | undefined }[] {
  if (!isAnalysis(pkg.plantilla)) return [];
  const spec = ANALYSES[pkg.plantilla];
  return spec.hechos.flatMap((factId) => {
    const found = fact(pkg, factId);
    return found ? [{ fact: found, detail: spec.detalle[factId] ? fact(pkg, spec.detalle[factId]) : undefined }] : [];
  });
}
