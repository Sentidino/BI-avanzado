import { z } from "zod";

import { CROSS_KEYS } from "@/lib/filters";
import { PRESETS } from "@/lib/periods";
import { ROLES } from "@/lib/roles";

/**
 * Un informe es configuración: este esquema es lo único que hay que cumplir para que se pinte.
 * No lleva código ni SQL; cada elemento nombra métricas y dimensiones del catálogo y el motor
 * hace las cuentas. Añadir un informe a un cliente es guardar un JSON, no desplegar.
 */
export const REPORT_SCHEMA_VERSION = 1;

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Solo minúsculas, números y guiones.").max(60);
const metric = z.string().regex(/^[a-z0-9_]+(?::[a-z0-9_]+)?$/).max(80);
const dimension = z.string().regex(/^[a-z_]+$/).max(40);
const crossKey = z.enum(CROSS_KEYS);
const text = z.string().max(400);
const short = z.string().max(120);

/** Destino de un clic: un ancla de la misma página («#detalle») o una ruta interna («/clientes»). */
const target = z.string().regex(/^(#[a-z0-9-]+|\/[a-z0-9/-]*)$/, "Debe ser un ancla (#…) o una ruta interna (/…).").max(120);

/**
 * Filtro cruzado que afecta a un elemento. «cliente» lo aplica tal cual; «cliente:contacto» lo
 * aplica como otra dimensión (un cliente visto como contacto en las métricas contables).
 */
const applies = z.string().regex(/^[a-z]+(?::[a-z]+)?$/).max(40);

/** Posición en una rejilla de 12 columnas. En móvil los elementos se apilan por orden. */
const position = z
  .object({
    x: z.number().int().min(0).max(11),
    y: z.number().int().min(0).max(200),
    w: z.number().int().min(1).max(12),
    h: z.number().int().min(1).max(12),
  })
  .strict()
  .refine((pos) => pos.x + pos.w <= 12, "El elemento se sale de la rejilla de 12 columnas.");

/** Textos que cambian cuando hay un filtro cruzado activo. «{valor}» es el nombre de lo filtrado. */
const whenFiltered = z
  .object({ filtro: crossKey, titulo: short.optional(), descripcion: text.optional(), vacio: text.optional() })
  .strict();

const base = {
  id: slug,
  pos: position,
  titulo: short.optional(),
  descripcion: text.optional(),
  /** Identificador para enlazar con «#ancla». */
  ancla: slug.optional(),
  aplica: z.array(applies).max(8).default([]),
  con_filtro: whenFiltered.optional(),
};

const kpiElement = z
  .object({
    ...base,
    tipo: z.literal("kpi"),
    /** Varias consultas en una misma fila de tarjetas: cada grupo admite filtros distintos. */
    grupos: z
      .array(z.object({ metricas: z.array(metric).min(1).max(12), aplica: z.array(applies).max(8).default([]) }).strict())
      .min(1)
      .max(6),
    /** La primera tarjeta, más grande. */
    destacado: z.boolean().default(false),
    enlace: target.optional(),
    enlaces: z.record(metric, target).optional(),
  })
  .strict();

const trendChart = z
  .object({
    ...base,
    tipo: z.literal("grafica"),
    forma: z.literal("evolucion"),
    metricas: z.array(metric).min(1).max(4),
    nombres: z.record(metric, short).optional(),
    /** «detalle»: el rango según el selector mes/trimestre/año. «12m»: los últimos doce meses. */
    rango: z.enum(["detalle", "12m"]).default("detalle"),
    /** Selector de detalle y profundización al hacer clic en un periodo. */
    detalle: z.boolean().default(true),
    /** Ancla a la que lleva el clic en un mes, el último nivel. */
    fondo: slug.optional(),
    /** Con una partida de la cuenta de resultados seleccionada, dibuja esa partida. */
    sigue_partida: z.boolean().default(false),
  })
  .strict();

const barsChart = z
  .object({
    ...base,
    tipo: z.literal("grafica"),
    forma: z.literal("barras"),
    metrica: metric.optional(),
    /** La métrica es la de la partida seleccionada en la cuenta de resultados. */
    metrica_de_partida: z.boolean().default(false),
    dimension,
    limite: z.number().int().min(1).max(50).default(10),
    /** Filtro cruzado que pone un clic en una barra. */
    filtra: crossKey.optional(),
    /** Filtros que dejan de tener sentido al cambiar este. */
    limpia: z.array(crossKey).max(4).default([]),
    /** Solo se consulta si ese filtro está activo (los productos de una categoría). */
    requiere: crossKey.optional(),
    /** El clic lleva a otro informe en vez de filtrar este. */
    destino: target.optional(),
    salto: slug.optional(),
    columna: short.default("Concepto"),
    columna_valor: short.default("Importe"),
    total: short.default("Sobre lo mostrado"),
    vacio: text.default("No hay datos en el periodo."),
    /**
     * Segunda forma de ver la misma métrica (por producto además de por categoría), con un
     * selector en la tarjeta. Sus barras no filtran: es para ver el ranking completo.
     */
    alternativa: z
      .object({
        dimension,
        /** Texto del selector para la vista principal y para esta. */
        etiqueta_principal: short,
        etiqueta: short,
        descripcion: text.optional(),
        columna: short.default("Concepto"),
        limite: z.number().int().min(1).max(50).default(15),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((el) => Boolean(el.metrica) !== el.metrica_de_partida, "Indica una métrica o que es la de la partida.");

const linesChart = z
  .object({
    ...base,
    tipo: z.literal("grafica"),
    /** Gastos de la cuenta de resultados por partida. Un clic filtra por esa partida. */
    forma: z.literal("partidas"),
    salto: slug.optional(),
    total: short.default("Sobre el gasto total"),
    vacio: text.default("No hay gastos contabilizados en el periodo."),
  })
  .strict();

const agingChart = z
  .object({
    ...base,
    tipo: z.literal("grafica"),
    forma: z.literal("antiguedad"),
    metrica: metric,
    vacio: text.default("No hay saldos pendientes."),
  })
  .strict();

const bridgeChart = z
  .object({
    ...base,
    tipo: z.literal("grafica"),
    /** Cascada de la cuenta de resultados, de los ingresos al resultado neto. */
    forma: z.literal("cascada"),
    destino: target.optional(),
    salto: slug.optional(),
  })
  .strict();

const entriesTable = z
  .object({
    ...base,
    tipo: z.literal("tabla"),
    fuente: z.literal("apuntes"),
    /** Líneas de informe cuyos apuntes se listan. */
    lineas: z.array(z.string().regex(/^[a-z_]+$/).max(40)).min(1).max(30),
    /** Describe los filtros activos en la entradilla. */
    describe_filtros: z.boolean().default(false),
    archivo: slug.default("apuntes"),
  })
  .strict();

const invoicesTable = z
  .object({
    ...base,
    tipo: z.literal("tabla"),
    fuente: z.literal("facturas"),
    clase: z.enum(["venta", "compra"]),
    /** Solo las que tienen saldo hoy, sea cual sea su fecha. */
    pendientes: z.boolean().default(false),
    archivo: slug.default("facturas"),
  })
  .strict();

const textElement = z
  .object({
    ...base,
    tipo: z.literal("texto"),
    cuerpo: z.string().max(2000),
    enlace: z.object({ texto: short, destino: target }).strict().optional(),
  })
  .strict();

const decisionsElement = z
  .object({
    ...base,
    /** Las recomendaciones más urgentes del informe de flujo de caja. */
    tipo: z.literal("decisiones"),
    maximo: z.number().int().min(1).max(6).default(3),
    destino: target.default("/informes/flujo-de-caja-libre"),
  })
  .strict();

/** Bloques de Sentidiño BI+ que un informe puede incluir. Lista cerrada: otro identificador se rechaza. */
export const BI_PLUS_BLOCKS = ["contexto", "cobertura", "hallazgos", "plan", "conciliacion_fiscal", "limitaciones", "narrativa"] as const;
export type BiPlusBlock = (typeof BI_PLUS_BLOCKS)[number];

const biPlusElement = z
  .object({
    ...base,
    tipo: z.literal("bi_plus"),
    bloque: z.enum(BI_PLUS_BLOCKS),
    /** Familias de controles que se muestran (integridad, pyg, bancos…). Vacío: todas. Solo cobertura y hallazgos. */
    familias: z.array(z.string().regex(/^[a-z_]+$/).max(40)).max(10).default([]),
    /** Filas que se muestran como máximo. Solo hallazgos y plan. */
    limite: z.number().int().min(1).max(100).default(25),
    /** Solo hallazgos: los estados que se listan. Por defecto, los abiertos. */
    solo_abiertos: z.boolean().default(true),
  })
  .strict();

export const elementSchema = z.union([
  kpiElement,
  trendChart,
  barsChart,
  linesChart,
  agingChart,
  bridgeChart,
  entriesTable,
  invoicesTable,
  textElement,
  decisionsElement,
  biPlusElement,
]);

export const reportSchema = z
  .object({
    esquema: z.literal(REPORT_SCHEMA_VERSION),
    slug,
    titulo: short.min(1),
    /** Entradilla bajo el título. */
    descripcion: text.default(""),
    /** Plantilla de BI+ de la que sale el informe; queda en el registro de cada ejecución. */
    plantilla: slug.optional(),
    /** Rol mínimo que puede ver el informe. Por defecto, cualquier usuario del cliente. */
    acceso: z.enum(ROLES).default("lector"),
    filtros: z
      .object({
        periodo: z.enum(PRESETS.map((p) => p.id) as [string, ...string[]]).default("anio"),
        /** Detalle temporal fijo en meses: el informe no deja cambiarlo ni profundizar. */
        detalle_fijo: z.boolean().default(false),
        /** Un filtro que solo cuenta si su padre está activo: { cuenta: "linea" }. */
        dependencias: z.partialRecord(crossKey, crossKey).default({}),
      })
      .strict()
      .default({ periodo: "anio", detalle_fijo: false, dependencias: {} }),
    elementos: z.array(elementSchema).min(1).max(40),
  })
  .strict()
  .superRefine((report, ctx) => {
    const ids = new Set<string>();
    for (const [index, element] of report.elementos.entries()) {
      if (ids.has(element.id)) {
        ctx.addIssue({ code: "custom", path: ["elementos", index, "id"], message: `El identificador «${element.id}» está repetido.` });
      }
      ids.add(element.id);
    }
  });

export type ReportConfig = z.infer<typeof reportSchema>;
export type ReportElement = z.infer<typeof elementSchema>;
export type ReportInput = z.input<typeof reportSchema>;

export type KpiElement = z.infer<typeof kpiElement>;
export type TrendElement = z.infer<typeof trendChart>;
export type BarsElement = z.infer<typeof barsChart>;
export type LinesElement = z.infer<typeof linesChart>;
export type AgingElement = z.infer<typeof agingChart>;
export type BridgeElement = z.infer<typeof bridgeChart>;
export type EntriesElement = z.infer<typeof entriesTable>;
export type InvoicesElement = z.infer<typeof invoicesTable>;
export type TextElement = z.infer<typeof textElement>;
export type DecisionsElement = z.infer<typeof decisionsElement>;
export type BiPlusElement = z.infer<typeof biPlusElement>;

/** Errores de validación en una lista legible, con la ruta de cada uno. */
export function reportIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 20).map((issue) => `${issue.path.join(".") || "informe"}: ${issue.message}`);
}

export type MetricUse = { metric: string; dimension?: string; element: string; applies: string[] };

/** Dimensión por la que acaba filtrando una entrada de `aplica`: «cliente:contacto» filtra por contacto. */
const appliedAs = (item: string) => item.split(":")[1] ?? item;

/** Métricas, dimensiones y filtros que usa un informe, para comprobarlos contra el catálogo. */
export function referencedMetrics(report: ReportConfig): MetricUse[] {
  const used: MetricUse[] = [];
  for (const element of report.elementos) {
    const applies = element.aplica.map(appliedAs);
    if (element.tipo === "kpi") {
      for (const group of element.grupos) {
        for (const id of group.metricas) used.push({ metric: id, element: element.id, applies: group.aplica.map(appliedAs) });
      }
    } else if (element.tipo === "grafica") {
      if (element.forma === "evolucion") for (const id of element.metricas) used.push({ metric: id, element: element.id, applies });
      if (element.forma === "barras" && element.metrica) {
        used.push({ metric: element.metrica, dimension: element.dimension, element: element.id, applies });
        if (element.alternativa) used.push({ metric: element.metrica, dimension: element.alternativa.dimension, element: element.id, applies });
      }
      if (element.forma === "antiguedad") used.push({ metric: element.metrica, dimension: "antiguedad", element: element.id, applies });
    }
  }
  return used;
}
