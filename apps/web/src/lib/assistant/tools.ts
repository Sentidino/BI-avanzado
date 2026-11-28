import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

import { getDiagnostic, getFinding, getApplicability, getMarginBridge, getFiscal, getFiscalSummary, getLatestRun, getPlan, getRecommendations, getSituation, listFindings } from "@/lib/bi-plus";
import { getEntries, getInvoices } from "@/lib/dashboard";
import { EngineError, engineFetch } from "@/lib/engine";
import { getForecasts, type Forecasts } from "@/lib/forecasts";
import { queryMetrics, type QueryResult } from "@/lib/metrics";
import { currentScope, requireModuleData, restricted } from "@/lib/scope";
import { compareSimScenarios, getSimLabForPlan, listSimScenarios, simHelpEnabled } from "@/lib/simulador";

import { compactSimCompare, compactSimLab, compactSimScenarios } from "./simulador-compact";
import { compactAuditSummary, compactDiagnostic, compactFinding, compactFindingList, compactFiscal, compactPlan, compactRecommendations, compactSituation, compactFiscalSummary, compactApplicability, compactMarginBridge } from "./audit-compact";

/**
 * Herramientas del asistente. Todas son de solo lectura y pasan por el motor con el tenant de la
 * sesión: Claude no ve la base de datos ni Odoo, y no puede pedir nada que el dashboard no enseñe.
 */
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const period = z.object({ desde: date, hasta: date }).strict();
const filters = z.record(z.string().max(40), z.array(z.union([z.number().int(), z.string().max(60)])).min(1).max(50));

const inputs = {
  consultar: z
    .object({
      metricas: z.array(z.string().max(60)).min(1).max(8),
      periodo: period,
      dimensiones: z.array(z.string().max(40)).max(2).optional(),
      filtros: filters.optional(),
      comparacion: z.enum(["periodo_anterior", "anio_anterior", "acumulado_ejercicio"]).optional(),
      granularidad: z.enum(["mes", "trimestre", "anio"]).optional(),
      orden: z.object({ por: z.string().max(60), sentido: z.enum(["asc", "desc"]).optional() }).strict().optional(),
      limite: z.number().int().min(1).max(50).optional(),
    })
    .strict(),
  valores_dimension: z
    .object({ dimension: z.string().max(40), busqueda: z.string().max(100).optional() })
    .strict(),
  detalle: z
    .object({
      tipo: z.enum(["apuntes", "facturas_venta", "facturas_compra"]),
      periodo: period,
      filtros: filters.optional(),
      pendientes: z.boolean().optional(),
      orden: z.enum(["fecha", "importe", "vencimiento", "pendiente"]).optional(),
      limite: z.number().int().min(1).max(30).optional(),
    })
    .strict(),
  prevision: z
    .object({ tipo: z.enum(["serie", "tesoreria"]), serie: z.string().max(60).optional() })
    .strict(),
  auditoria: z
    .object({
      tipo: z.enum(["resumen", "hallazgos", "hallazgo", "plan", "diagnostico", "fiscal", "fiscal_resumen", "aplicabilidad", "margen", "situacion", "recomendaciones"]),
      id: z.number().int().min(1).optional(),
      estado: z.array(z.enum(["abierto", "en_revision", "confirmado", "descartado", "accion_pendiente", "pendiente_verificacion", "cerrado"])).max(7).optional(),
      severidad: z.array(z.enum(["critica", "alta", "media", "leve"])).max(4).optional(),
      regla: z.string().regex(/^[A-Z]\d{2}$/).optional(),
      empresa: z.number().int().min(0).optional(),
      ejercicio: z.number().int().min(2000).max(2100).optional(),
      limite: z.number().int().min(1).max(15).optional(),
    })
    .strict(),
  simulador: z
    .object({
      tipo: z.enum(["plan", "escenario_actual", "escenarios", "comparar", "probar"]),
      plan: z.number().int().min(1).optional(),
      escenarios: z.array(z.number().int().min(1)).min(2).max(3).optional(),
      palancas: z.record(z.string().max(40), z.unknown()).optional(),
    })
    .strict(),
  mostrar_grafica: z
    .object({
      consulta_id: z.string().max(10),
      tipo: z.enum(["lineas", "barras", "tabla"]),
      titulo: z.string().max(120),
      metricas: z.array(z.string().max(60)).min(1).max(3).optional(),
    })
    .strict(),
};

export type ToolName = keyof typeof inputs;

const periodSchema = {
  type: "object",
  properties: {
    desde: { type: "string", description: "Primer día, AAAA-MM-DD." },
    hasta: { type: "string", description: "Último día incluido, AAAA-MM-DD." },
  },
  required: ["desde", "hasta"],
  additionalProperties: false,
} as const;

const filtersSchema = {
  type: "object",
  description:
    "Filtros por dimensión: { dimensión: [identificadores] }. Los identificadores salen de valores_dimension, nunca de un nombre escrito a mano.",
  additionalProperties: { type: "array", items: { type: ["integer", "string"] } },
} as const;

export const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: "consultar",
    description:
      "Calcula una o varias métricas del catálogo en un periodo. Es la única fuente de cifras. Con `comparacion` devuelve también el valor de comparación y la variación absoluta y porcentual ya calculadas. Con `granularidad` devuelve una fila por mes, trimestre o año. Con `dimensiones` desglosa (por cliente, cuenta, producto…). Devuelve un `consulta_id` para usar en mostrar_grafica.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        metricas: { type: "array", items: { type: "string" }, description: "Identificadores del catálogo, de 1 a 8." },
        periodo: periodSchema,
        dimensiones: { type: "array", items: { type: "string" }, description: "Hasta 2 dimensiones de desglose." },
        filtros: filtersSchema,
        comparacion: { type: "string", enum: ["periodo_anterior", "anio_anterior", "acumulado_ejercicio"] },
        granularidad: { type: "string", enum: ["mes", "trimestre", "anio"] },
        orden: {
          type: "object",
          properties: { por: { type: "string" }, sentido: { type: "string", enum: ["asc", "desc"] } },
          required: ["por"],
          additionalProperties: false,
        },
        limite: { type: "integer", description: "Máximo de filas, hasta 50." },
      },
      required: ["metricas", "periodo"],
      additionalProperties: false,
    },
  },
  {
    name: "valores_dimension",
    description:
      "Busca por nombre los valores de una dimensión y devuelve sus identificadores, para poder filtrar. Úsala cuando la pregunta nombre a un cliente, proveedor, producto, categoría, cuenta, comercial o empresa. Dimensiones: empresa, cuenta, linea, diario, cliente, proveedor, contacto, producto, categoria, comercial.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        dimension: { type: "string" },
        busqueda: { type: "string", description: "Parte del nombre. Vacío devuelve los primeros valores." },
      },
      required: ["dimension"],
      additionalProperties: false,
    },
  },
  {
    name: "detalle",
    description:
      "Devuelve las filas que componen una cifra: apuntes contables (filtros: empresa, cuenta, contacto, diario, linea) o facturas de venta o de compra (filtros: empresa, contacto, comercial). Con `pendientes: true` devuelve las facturas con saldo pendiente hoy, sin importar su fecha, con sus días de retraso. Incluye los totales de todo el conjunto.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: ["apuntes", "facturas_venta", "facturas_compra"] },
        periodo: periodSchema,
        filtros: filtersSchema,
        pendientes: { type: "boolean" },
        orden: { type: "string", enum: ["fecha", "importe", "vencimiento", "pendiente"] },
        limite: { type: "integer", description: "Máximo de filas, hasta 30." },
      },
      required: ["tipo", "periodo"],
      additionalProperties: false,
    },
  },
  {
    name: "prevision",
    description:
      "Devuelve una previsión ya calculada por el motor. Es la única fuente de cifras de futuro: úsala para «cómo cerraremos el año», «cuánto ingresaremos el mes que viene» o «cómo estará la caja». Con tipo `serie` da la previsión mensual a doce meses de una serie (ingresos, gastos, margen_bruto, ebitda, resultado_neto, o una familia de producto con el identificador `familia:<id>`), con el cierre previsto del ejercicio (lo real hasta el último mes cerrado más lo previsto), los intervalos al 80 % y al 95 %, el modelo elegido y su error histórico (WAPE, en tanto por ciento). Con tipo `tesoreria` da el saldo de caja previsto a 13 semanas en tres escenarios. Si no se indica `serie`, devuelve la lista de series disponibles.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: ["serie", "tesoreria"] },
        serie: { type: "string", description: "Identificador de la serie. Solo con tipo `serie`." },
      },
      required: ["tipo"],
      additionalProperties: false,
    },
  },
  {
    name: "auditoria",
    description:
      "Consulta de solo lectura la auditoría y la consultoría de Sentidiño BI+, con las cifras ya calculadas por el motor. `resumen`: última revisión de controles, su cobertura y cuántos hallazgos quedan por resolver, vencidos o sin responsable. `hallazgos`: lista de hallazgos (filtra por `estado`, `severidad` o `regla`; por defecto los que quedan por resolver). `hallazgo`: la ficha de un hallazgo por `id`, con hechos, explicaciones alternativas, evidencia y propuesta. `plan`: el plan de mejora y su cartera, con lo previsto y lo verificado por separado. `diagnostico`: puente de ventas (volumen, mezcla y precio), rentabilidad con cobertura de costes, estimación de circulante y punto de equilibrio de los últimos 12 meses (opcionalmente de una `empresa`). `fiscal`: perfil fiscal (territorio y régimen) de una `empresa`, sus obligaciones y su estado. `margen`: puente del margen bruto de los últimos 12 meses frente a los 12 anteriores (volumen, mezcla, precio y coste unitario) con su árbol de causas como hipótesis y la cobertura de coste (opcionalmente de una `empresa`). `aplicabilidad`: pistas de si el territorio fiscal indicado y las obligaciones encajan con los impuestos que usan los datos de una `empresa` (son pistas por el nombre de los impuestos de Odoo, no conclusiones; el sector no se evalúa). `fiscal_resumen`: la situación fiscal de una `empresa` y un `ejercicio` en una vista: declaraciones que valen, deuda de cada una, estado de los controles fiscales con sus hallazgos abiertos y, sobre todo, lo que falta para poder concluir; es el mejor punto de partida para cualquier pregunta fiscal. `situacion`: el tablero «Situación de la empresa» de una `empresa` (resultados y caja de los últimos 12 meses frente a los 12 anteriores con su lectura, fiabilidad de los datos, hallazgos principales y marco fiscal); es el mejor punto de partida para «cómo está la empresa». `recomendaciones`: las mejoras del catálogo que aplican hoy a una `empresa`, cada una con su evidencia, qué hacer, cómo medirlo y sus límites, y las que no se han podido evaluar. Solo está disponible para quien tiene acceso a Sentidiño BI+.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: ["resumen", "hallazgos", "hallazgo", "plan", "diagnostico", "fiscal", "fiscal_resumen", "aplicabilidad", "margen", "situacion", "recomendaciones"] },
        id: { type: "integer", description: "Identificador del hallazgo. Solo con tipo `hallazgo`." },
        estado: { type: "array", items: { type: "string", enum: ["abierto", "en_revision", "confirmado", "descartado", "accion_pendiente", "pendiente_verificacion", "cerrado"] }, description: "Solo con tipo `hallazgos`." },
        severidad: { type: "array", items: { type: "string", enum: ["critica", "alta", "media", "leve"] }, description: "Solo con tipo `hallazgos`." },
        regla: { type: "string", description: "Identificador de un control, por ejemplo G01 o F01. Solo con tipo `hallazgos`." },
        empresa: { type: "integer", description: "Identificador de empresa. Con tipo `diagnostico`, `margen`, `fiscal`, `fiscal_resumen`, `aplicabilidad`, `situacion` o `recomendaciones`; sin él, los cuatro últimos devuelven la primera empresa y la lista de las disponibles." },
        ejercicio: { type: "integer", description: "Año del ejercicio. Solo con tipo `fiscal_resumen`; sin él, el año en curso." },
        limite: { type: "integer", description: "Máximo de hallazgos, hasta 15. Solo con tipo `hallazgos`." },
      },
      required: ["tipo"],
      additionalProperties: false,
    },
  },
  {
    name: "simulador",
    description:
      "Lee, en solo lectura, el Simulador de gestión del usuario: un plan o presupuesto con sus escenarios. Nunca guarda ni cambia nada y es la única fuente de cifras del simulador: las calcula el motor. `plan`: el plan simulado sin tocar nada, mes a mes (ventas, resultado y caja). `escenario_actual`: lo que el usuario tiene movido ahora en el laboratorio, frente al plan, con el efecto de cada palanca. `escenarios`: los escenarios guardados del plan. `comparar`: de 2 a 3 escenarios guardados (`escenarios`: sus identificadores), recalculados con el plan actual y con las diferencias frente al primero. `probar`: simula unas `palancas` que tú propones (texto decimal: volumen_pct, precio_pct, personal_pct, gastos_fijos_pct, dias_cobro, dias_pago) para responder «¿y si…?»; el resultado es una hipótesis que no se guarda y así hay que decirlo. El plan sale del contexto de la página (`plan`) si no lo indicas.",
    input_schema: {
      type: "object",
      properties: {
        tipo: { type: "string", enum: ["plan", "escenario_actual", "escenarios", "comparar", "probar"] },
        plan: { type: "integer", description: "Identificador del plan. Si falta, el de la página en la que está el usuario." },
        escenarios: { type: "array", items: { type: "integer" }, description: "Para `comparar`: de 2 a 3 identificadores de escenarios guardados del mismo plan." },
        palancas: { type: "object", description: "Para `probar`: las palancas a simular, con porcentajes e importes como texto decimal.", additionalProperties: true },
      },
      required: ["tipo"],
      additionalProperties: false,
    },
  },
  {
    name: "mostrar_grafica",
    description:
      "Enseña al usuario los datos de una consulta ya hecha, con los mismos componentes del dashboard. `lineas` para una evolución (consulta con granularidad), `barras` para comparar categorías (consulta con una dimensión), `tabla` para lo demás. Llámala una vez, con la consulta que mejor responde a la pregunta.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        consulta_id: { type: "string", description: "El consulta_id devuelto por consultar." },
        tipo: { type: "string", enum: ["lineas", "barras", "tabla"] },
        titulo: { type: "string", description: "Título que dice la métrica o la conclusión." },
        metricas: { type: "array", items: { type: "string" }, description: "Métricas a dibujar, hasta 3. Por defecto, todas." },
      },
      required: ["consulta_id", "tipo", "titulo"],
      additionalProperties: false,
    },
  },
];

/** Lo que se enseña al usuario: los datos vienen del motor, no del texto del modelo. */
export type Visualization = {
  tipo: "lineas" | "barras" | "tabla";
  titulo: string;
  unidad: string;
  series: { id: string; nombre: string }[];
  granularidad: "mes" | "trimestre" | "anio" | null;
  filas: { etiqueta: string; periodo: string | null; valores: Record<string, string | null> }[];
};

/** Una consulta hecha en la conversación, para explicar cómo se ha calculado la respuesta. */
export type QueryRecord = {
  id: string;
  metricas: { id: string; nombre: string; formula: string; unidad: string }[];
  periodo: { desde: string; hasta: string };
  comparacion: string | null;
  periodoComparacion: { desde: string; hasta: string } | null;
  dimensiones: string[];
  filtros: Record<string, (number | string)[]>;
  ultimaSincronizacion: string | null;
  fiable: boolean;
};

export type SimulatorContext = {
  /** Plan en cuya página está el usuario. */
  plan: number;
  /** Palancas que tiene movidas ahora en el laboratorio, tal como las enviaría al motor. */
  palancas: Record<string, unknown> | null;
};

export type ToolContext = {
  tenantId: string;
  /** Usuario de la sesión: el simulador es por usuario y sus planes son privados. */
  userId: string | null;
  simulador: SimulatorContext | null;
  /** Resultados de consultar, por consulta_id. */
  queries: Map<string, QueryResult>;
  /** Consultas pedidas hasta ahora; de aquí sale el consulta_id. */
  sequence: number;
  records: QueryRecord[];
  /** Todo lo que han devuelto las herramientas: contra esto se verifican las cifras. */
  data: unknown[];
  visualizations: Visualization[];
};

export function newToolContext(tenantId: string, extra: { userId?: string | null; simulador?: SimulatorContext | null } = {}): ToolContext {
  return { tenantId, userId: extra.userId ?? null, simulador: extra.simulador ?? null, queries: new Map(), sequence: 0, records: [], data: [], visualizations: [] };
}

const catalogSchema = z.object({
  metricas: z.array(
    z.object({
      id: z.string(),
      nombre: z.string(),
      descripcion: z.string(),
      categoria: z.string(),
      unidad: z.string(),
      formula: z.string(),
      dimensiones: z.array(z.string()),
      filtros: z.array(z.string()),
      foto_actual: z.boolean(),
    }),
  ),
  dimensiones: z.array(z.object({ id: z.string(), nombre: z.string() })),
});

/**
 * Catálogo en texto, para las instrucciones del asistente. Va en el prompt de sistema y no como
 * herramienta: es igual en todas las preguntas, así que Anthropic lo guarda en caché y cuesta una
 * décima parte que pedirlo cada vez.
 */
export async function catalogText(tenantId: string): Promise<string> {
  const catalog = catalogSchema.parse(await engineFetch("/catalog", { tenantId }));
  const metrics = [...catalog.metricas]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(
      (m) =>
        `- ${m.id} · ${m.nombre} · ${m.unidad}${m.foto_actual ? " · foto actual" : ""}\n  ${m.descripcion}\n  Cálculo: ${m.formula}\n  Desglosa por: ${m.dimensiones.join(", ") || "nada"}. Filtra por: ${m.filtros.join(", ") || "nada"}.`,
    );
  const dimensions = catalog.dimensiones.map((d) => `${d.id} (${d.nombre})`).join(", ");
  return `# Catálogo de métricas\n\nEstas son todas las métricas que existen. Usa sus identificadores exactos.\n\n${metrics.join("\n")}\n\n# Dimensiones\n\n${dimensions}`;
}

function compactQuery(id: string, result: QueryResult) {
  return {
    consulta_id: id,
    filas: result.filas,
    metadatos: {
      metricas: result.metadatos.metricas,
      periodo: result.metadatos.periodo,
      periodo_comparacion: result.metadatos.periodo_comparacion,
      ultima_sincronizacion: result.metadatos.ultima_sincronizacion,
      datos_fiables: result.metadatos.fiable,
      truncado: result.metadatos.truncado,
    },
  };
}

function visualize(input: z.infer<typeof inputs.mostrar_grafica>, result: QueryResult): Visualization {
  const ids = (input.metricas ?? Object.keys(result.metadatos.metricas)).filter((id) => id in result.metadatos.metricas).slice(0, 3);
  const dimension = Object.keys(result.metadatos.dimensiones)[0];
  const granularidad = (result.metadatos.granularidad as Visualization["granularidad"]) ?? null;
  const first = result.metadatos.metricas[ids[0] ?? ""];
  return {
    tipo: input.tipo === "lineas" && !granularidad ? "tabla" : input.tipo === "barras" && !dimension ? "tabla" : input.tipo,
    titulo: input.titulo,
    unidad: first?.unidad ?? "moneda",
    series: ids.map((id) => ({ id, nombre: result.metadatos.metricas[id]?.nombre ?? id })),
    granularidad,
    filas: result.filas.slice(0, 50).map((row) => ({
      etiqueta: (dimension ? row.dimensiones[dimension]?.nombre : null) ?? row.periodo ?? "Total",
      periodo: row.periodo,
      valores: Object.fromEntries(ids.map((id) => [id, row.valores[id] ?? null])),
    })),
  };
}

/** Tanto por uno a tanto por ciento con un decimal, como texto: «0.0717» -> «7.2». */
const toPercent = (value: string | null) => (value === null ? null : (Number(value) * 100).toFixed(1));

/** Previsión de una serie, resumida para Claude: sin la historia, que no hace falta para responder. */
function compactSeries(series: Forecasts["series"][number]) {
  if (!series.disponible) {
    return { serie: series.id, nombre: series.nombre, disponible: false, motivo: series.motivo, meses_historia: series.meses_historia };
  }
  return {
    serie: series.id,
    nombre: series.nombre,
    disponible: true,
    es_una_estimacion: true,
    intervalos_de_confianza_pct: [80, 95],
    modelo: series.modelo_nombre,
    error_historico_wape_pct: toPercent(series.wape),
    error_de_la_referencia_pct: toPercent(series.wape_referencia),
    meses_validados: series.meses_validacion,
    meses_historia: series.meses_historia,
    avisos: series.avisos,
    mes_en_curso: series.mes_en_curso,
    cierre_ejercicio: series.cierre_ejercicio,
    meses_previstos: series.puntos.map((p) => ({ mes: p.mes, valor: p.valor, inf80: p.inf80, sup80: p.sup80 })),
  };
}

function compactTreasury(treasury: NonNullable<Forecasts["tesoreria"]>) {
  return {
    es_una_estimacion: true,
    fecha: treasury.fecha,
    saldo_hoy: treasury.saldo_inicial,
    escenarios: treasury.escenarios.map((s) => ({
      id: s.id,
      nombre: s.nombre,
      descripcion: s.descripcion,
      saldo_final_semana_13: s.saldo_final,
      saldo_minimo: s.saldo_minimo,
      semana_del_minimo: s.semana_minima,
      primera_semana_en_negativo: s.semana_descubierto,
      saldo_por_semana: s.semanas.map((w) => ({ semana: w.semana, entradas: w.entradas, salidas: w.salidas, saldo: w.saldo })),
    })),
    semanas: treasury.semanas,
    retraso_medio_cobro_dias: treasury.supuestos.retraso_cobro_dias,
    retraso_medio_pago_dias: treasury.supuestos.retraso_pago_dias,
    error_historico: treasury.error_historico,
    recurrentes: treasury.recurrentes.map((r) => ({ tipo: r.tipo, concepto: r.concepto, importe_mensual: r.importe_mensual })),
    avisos: treasury.avisos,
  };
}

/** El enlace a Odoo es para la interfaz; a Claude no le aporta nada. */
const withoutLink = <T extends { url_odoo: string | null }>(row: T): Omit<T, "url_odoo"> => {
  const copy: Partial<T> = { ...row };
  delete copy.url_odoo;
  return copy as Omit<T, "url_odoo">;
};

const numericFilters = (value: Record<string, (number | string)[]> | undefined, allowed: string[]) =>
  Object.fromEntries(
    Object.entries(value ?? {})
      .filter(([key]) => allowed.includes(key))
      .map(([key, list]) => [key, list.map(Number).filter(Number.isInteger)]),
  );

/**
 * Ejecuta una herramienta. Devuelve el contenido para Claude y si fue un error. Un error del motor
 * vuelve como texto para que Claude corrija la llamada; nunca se inventa un resultado.
 */
export async function runTool(
  name: string,
  rawInput: unknown,
  context: ToolContext,
): Promise<{ content: string; isError: boolean }> {
  if (!(name in inputs)) return { content: `La herramienta ${name} no existe.`, isError: true };
  const parsed = inputs[name as ToolName].safeParse(rawInput);
  if (!parsed.success) {
    return { content: `Parámetros no válidos: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`, isError: true };
  }
  try {
    let output: unknown;
    switch (name as ToolName) {
      case "consultar": {
        const input = parsed.data as z.infer<typeof inputs.consultar>;
        // El identificador se reserva antes de esperar al motor: dos consultas del mismo turno
        // van en paralelo y cada una debe conservar el suyo, en el orden en que Claude las pidió.
        context.sequence += 1;
        const id = `c${context.sequence}`;
        const result = await queryMetrics(context.tenantId, { ...input, limite: input.limite ?? 30 });
        context.queries.set(id, result);
        context.records.push({
          id,
          metricas: Object.entries(result.metadatos.metricas).map(([metric, info]) => ({
            id: metric,
            nombre: info.nombre,
            formula: info.formula,
            unidad: info.unidad,
          })),
          periodo: result.metadatos.periodo,
          comparacion: result.metadatos.comparacion,
          periodoComparacion: result.metadatos.periodo_comparacion,
          dimensiones: input.dimensiones ?? [],
          filtros: input.filtros ?? {},
          ultimaSincronizacion: result.metadatos.ultima_sincronizacion,
          fiable: result.metadatos.fiable,
        });
        output = compactQuery(id, result);
        break;
      }
      case "valores_dimension": {
        const input = parsed.data as z.infer<typeof inputs.valores_dimension>;
        // Quien solo ve su cartera no puede buscar entre todos los clientes o productos.
        if ((await currentScope()).comercial) throw restricted();
        output = await engineFetch("/reports/dimension-values", {
          method: "POST",
          tenantId: context.tenantId,
          body: { dimension: input.dimension, busqueda: input.busqueda ?? "", limite: 10 },
        });
        break;
      }
      case "detalle": {
        const input = parsed.data as z.infer<typeof inputs.detalle>;
        const limite = input.limite ?? 15;
        if (input.tipo === "apuntes") {
          const allowed = ["empresa", "cuenta", "contacto", "diario"];
          const linea = (input.filtros?.linea ?? []).map(String);
          const data = await getEntries(context.tenantId, {
            periodo: input.periodo,
            filtros: { ...numericFilters(input.filtros, allowed), ...(linea.length ? { linea } : {}) },
            orden: input.orden === "importe" ? "importe" : "fecha",
            limite,
          });
          output = { filas: data.filas.map(withoutLink), total: data.total, truncado: data.metadatos.truncado };
        } else {
          const data = await getInvoices(context.tenantId, {
            tipo: input.tipo === "facturas_venta" ? "venta" : "compra",
            periodo: input.periodo,
            pendientes: input.pendientes ?? false,
            filtros: numericFilters(input.filtros, ["empresa", "contacto", "comercial"]),
            orden: input.orden ?? "fecha",
            limite,
          });
          output = { filas: data.filas.map(withoutLink), total: data.total, truncado: data.metadatos.truncado };
        }
        break;
      }
      case "prevision": {
        const input = parsed.data as z.infer<typeof inputs.prevision>;
        const forecasts = await getForecasts(context.tenantId);
        const record = (nombre: string, formula: string, periodo: { desde: string; hasta: string }) => {
          context.sequence += 1;
          context.records.push({
            id: `c${context.sequence}`,
            metricas: [{ id: "prevision", nombre, formula, unidad: "moneda" }],
            periodo,
            comparacion: null,
            periodoComparacion: null,
            dimensiones: [],
            filtros: {},
            ultimaSincronizacion: forecasts.calculado,
            fiable: true,
          });
        };
        if (input.tipo === "tesoreria") {
          if (!forecasts.tesoreria) {
            return { content: "Todavía no hay previsión de tesorería calculada: se calcula al terminar la sincronización.", isError: true };
          }
          const weeks = forecasts.tesoreria.semanas;
          record(
            "Previsión de tesorería a 13 semanas",
            "Saldo de hoy más cobros y pagos pendientes en la fecha en que suele pagar cada contacto, más recurrentes. Es una estimación.",
            { desde: forecasts.tesoreria.fecha, hasta: weeks.at(-1)?.hasta ?? forecasts.tesoreria.fecha },
          );
          output = compactTreasury(forecasts.tesoreria);
          break;
        }
        const series = forecasts.series.find((item) => item.id === input.serie);
        if (!series) {
          // Lista de series: no lleva cifras, así que no entra en lo verificable.
          return {
            content: JSON.stringify({
              series_disponibles: forecasts.series.map((item) => ({ serie: item.id, nombre: item.nombre, disponible: item.disponible })),
              nota: forecasts.series.length ? "Vuelve a llamar con una de estas series." : "Todavía no hay previsiones calculadas.",
            }),
            isError: false,
          };
        }
        if (series.disponible) {
          record(
            `Previsión de ${series.nombre.toLowerCase()}`,
            `${series.modelo_nombre}; error histórico (WAPE) del ${toPercent(series.wape) ?? "—"} % sobre ${series.meses_validacion} meses. Es una estimación.`,
            { desde: series.puntos[0]?.mes ?? series.mes_en_curso.mes, hasta: series.puntos.at(-1)?.mes ?? series.mes_en_curso.mes },
          );
        }
        output = compactSeries(series);
        break;
      }
      case "auditoria": {
        const input = parsed.data as z.infer<typeof inputs.auditoria>;
        // La auditoría es de toda la empresa: quien solo ve su cartera comercial no puede verla.
        if ((await currentScope()).comercial) throw restricted();
        const pendingStates = ["abierto", "en_revision", "confirmado", "accion_pendiente", "pendiente_verificacion"];
        switch (input.tipo) {
          case "resumen": {
            const latest = await getLatestRun(context.tenantId);
            output = compactAuditSummary({ ejecucion: latest.ejecucion, hallazgos: latest.hallazgos });
            break;
          }
          case "hallazgos":
            output = compactFindingList(
              await listFindings(context.tenantId, { estado: input.estado ?? pendingStates, severidad: input.severidad ?? [], regla: input.regla ? [input.regla] : [], orden: "severidad", pagina: 1 }),
            );
            break;
          case "hallazgo":
            if (!input.id) return { content: "Falta el `id` del hallazgo.", isError: true };
            output = compactFinding(await getFinding(context.tenantId, input.id));
            break;
          case "plan":
            output = compactPlan(await getPlan(context.tenantId));
            break;
          case "diagnostico":
            output = compactDiagnostic(await getDiagnostic(context.tenantId, { ...(input.empresa !== undefined ? { empresa: input.empresa } : {}), dias_cobro: 10, dias_inventario: 10, dias_pago: 10 }));
            break;
          case "fiscal":
            output = compactFiscal(await getFiscal(context.tenantId, input.empresa));
            break;
          case "fiscal_resumen":
            output = compactFiscalSummary(await getFiscalSummary(context.tenantId, input.empresa, input.ejercicio));
            break;
          case "aplicabilidad":
            output = compactApplicability(await getApplicability(context.tenantId, input.empresa));
            break;
          case "margen":
            output = compactMarginBridge(await getMarginBridge(context.tenantId, input.empresa));
            break;
          case "situacion":
            output = compactSituation(await getSituation(context.tenantId, input.empresa));
            break;
          case "recomendaciones":
            output = compactRecommendations(await getRecommendations(context.tenantId, input.empresa));
            break;
        }
        break;
      }
      case "simulador": {
        const input = parsed.data as z.infer<typeof inputs.simulador>;
        // El simulador es un módulo que se activa persona a persona y que no existe con ámbito comercial.
        await requireModuleData("simulador");
        if ((await currentScope()).comercial) throw restricted();
        if (!context.userId) return { content: "No hay una sesión de usuario para leer el simulador.", isError: true };
        if (!(await simHelpEnabled(context.tenantId))) {
          return { content: "La ayuda con Claude está desactivada para el simulador (Ajustes → Simulador). Dilo sin rodeos.", isError: true };
        }
        const plan = input.plan ?? context.simulador?.plan;
        if (!plan) return { content: "Falta el `plan`: el usuario no está en la página de un plan. Pídele que abra el plan y vuelva a preguntar.", isError: true };
        switch (input.tipo) {
          case "plan":
            output = compactSimLab(await getSimLabForPlan(context.tenantId, context.userId, plan, {}), null, null);
            break;
          case "escenario_actual": {
            const moved = context.simulador?.palancas ?? {};
            output = compactSimLab(await getSimLabForPlan(context.tenantId, context.userId, plan, moved), moved, "actual");
            break;
          }
          case "probar": {
            if (!input.palancas || Object.keys(input.palancas).length === 0) return { content: "Falta `palancas`: qué quieres probar.", isError: true };
            if (JSON.stringify(input.palancas).length > 20_000) return { content: "Hay demasiadas palancas: prueba menos cosas a la vez.", isError: true };
            output = compactSimLab(await getSimLabForPlan(context.tenantId, context.userId, plan, input.palancas), input.palancas, "hipotesis");
            break;
          }
          case "escenarios":
            output = compactSimScenarios(await listSimScenarios(context.tenantId, context.userId, plan));
            break;
          case "comparar":
            if (!input.escenarios) return { content: "Falta `escenarios`: de 2 a 3 identificadores de escenarios guardados (míralos con `escenarios`).", isError: true };
            output = compactSimCompare(await compareSimScenarios(context.tenantId, context.userId, input.escenarios));
            break;
        }
        break;
      }
      case "mostrar_grafica": {
        const input = parsed.data as z.infer<typeof inputs.mostrar_grafica>;
        const result = context.queries.get(input.consulta_id);
        if (!result) return { content: `No existe la consulta ${input.consulta_id}. Llama antes a consultar.`, isError: true };
        const visualization = visualize(input, result);
        context.visualizations.splice(0, context.visualizations.length, visualization);
        return { content: `Se enseña al usuario como ${visualization.tipo}.`, isError: false };
      }
    }
    context.data.push(output);
    return { content: JSON.stringify(output), isError: false };
  } catch (error) {
    if (error instanceof EngineError && error.kind === "restricted") return { content: `No disponible para este usuario: ${error.message}`, isError: true };
    if (error instanceof EngineError) return { content: `El motor no ha podido responder: ${error.message}`, isError: true };
    if (error instanceof z.ZodError) return { content: "El motor ha devuelto datos con un formato inesperado.", isError: true };
    throw error;
  }
}
