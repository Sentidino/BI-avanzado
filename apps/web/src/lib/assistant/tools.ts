import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

import { getEntries, getInvoices } from "@/lib/dashboard";
import { EngineError, engineFetch } from "@/lib/engine";
import { queryMetrics, type QueryResult } from "@/lib/metrics";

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

export type ToolContext = {
  tenantId: string;
  /** Resultados de consultar, por consulta_id. */
  queries: Map<string, QueryResult>;
  /** Consultas pedidas hasta ahora; de aquí sale el consulta_id. */
  sequence: number;
  records: QueryRecord[];
  /** Todo lo que han devuelto las herramientas: contra esto se verifican las cifras. */
  data: unknown[];
  visualizations: Visualization[];
};

export function newToolContext(tenantId: string): ToolContext {
  return { tenantId, queries: new Map(), sequence: 0, records: [], data: [], visualizations: [] };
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
    if (error instanceof EngineError) return { content: `El motor no ha podido responder: ${error.message}`, isError: true };
    if (error instanceof z.ZodError) return { content: "El motor ha devuelto datos con un formato inesperado.", isError: true };
    throw error;
  }
}
