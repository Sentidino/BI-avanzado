import { z } from "zod";

import { CONFIDENCE_LABELS, DATA_NEEDS, FRAMEWORKS, FINDING_STATUS_LABELS, NATURES, SEVERITIES } from "@/lib/bi-plus-labels";

/** Catálogo de controles de Sentidiño BI+ con el corte de datos del cliente, tal como lo da el motor. */
export const controlsSchema = z.object({
  version: z.number(),
  familias: z.array(z.object({ id: z.string(), nombre: z.string(), datos: z.partialRecord(z.enum(DATA_NEEDS), z.number()) })),
  controles: z.array(
    z.object({
      id: z.string(),
      familia: z.string(),
      nombre: z.string(),
      datos: z.enum(DATA_NEEDS),
      fuentes: z.array(z.string()),
      nota: z.string().nullable().optional(),
      estado: z.enum(["no_implementado", "implementado"]),
    }),
  ),
  resumen: z.object({ total: z.number(), implementados: z.number(), datos: z.partialRecord(z.enum(DATA_NEEDS), z.number()) }),
  corte: z.object({ sincronizacion_id: z.number().nullable(), fin: z.string().nullable(), cuadre_correcto: z.boolean() }),
});
export type ControlCatalog = z.infer<typeof controlsSchema>;

const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const status = z.enum(Object.keys(FINDING_STATUS_LABELS) as [keyof typeof FINDING_STATUS_LABELS, ...(keyof typeof FINDING_STATUS_LABELS)[]]);
const confidence = z.enum(Object.keys(CONFIDENCE_LABELS) as ["alta", "media", "baja"]);

/** Una ejecución de los controles: qué regla dio qué resultado y con qué cobertura. */
export const runSchema = z.object({
  id: z.number(),
  estado: z.string(),
  corte: z.string(),
  sincronizacion_id: z.number(),
  version_catalogo: z.number(),
  version_reglas: z.string(),
  iniciado: z.string(),
  finalizado: z.string().nullable(),
  reutilizada: z.boolean().optional(),
  resultados: z.array(
    z.object({
      regla: z.string(),
      nombre: z.string(),
      estado: z.enum(["conforme", "incidencia", "revision", "no_probado", "no_aplica"]),
      poblacion: z.number(),
      evaluados: z.number(),
      excepciones: z.number(),
      motivo: z.string().nullable(),
    }),
  ),
  cobertura: z.object({
    total: z.number(),
    ejecutados: z.number(),
    conformes: z.number(),
    incidencias: z.number(),
    revision: z.number(),
    sin_resultado: z.number(),
  }),
});
export type AuditRun = z.infer<typeof runSchema>;

export const latestRunSchema = z.object({
  ejecucion: runSchema.nullable(),
  corte: controlsSchema.shape.corte,
  hallazgos: z.object({ pendientes: z.number(), vencidos: z.number(), sin_responsable: z.number() }),
});

export const findingListSchema = z.object({
  total: z.number(),
  pagina: z.number(),
  por_pagina: z.number(),
  hallazgos: z.array(
    z.object({
      id: z.number(),
      regla: z.string(),
      titulo: z.string(),
      empresa: z.string().nullable(),
      naturaleza: z.enum(NATURES),
      severidad: z.enum(SEVERITIES),
      confianza: confidence,
      estado: status,
      importe_observado: decimal.nullable(),
      responsable: z.string().nullable(),
      vence: z.string().nullable(),
      actualizado: z.string(),
      no_reaparece: z.boolean(),
      vencido: z.boolean(),
    }),
  ),
});
export type FindingList = z.infer<typeof findingListSchema>;

export const findingDetailSchema = z.object({
  id: z.number(),
  regla: z.string(),
  regla_nombre: z.string(),
  titulo: z.string(),
  empresa: z.string().nullable(),
  naturaleza: z.enum(NATURES),
  severidad: z.enum(SEVERITIES),
  confianza: confidence,
  estado: status,
  importe_observado: decimal.nullable(),
  impacto_confirmado: decimal.nullable(),
  responsable: z.string().nullable(),
  responsable_id: z.string().nullable(),
  vence: z.string().nullable(),
  hechos: z.array(z.string()),
  hipotesis: z.array(z.string()),
  falta_evidencia: z.array(z.string()),
  impacto: z.array(
    z.object({
      dimension: z.enum(["Resultado", "Balance", "Caja", "Impuestos"]),
      importe: decimal.nullable(),
      nota: z.string(),
    }),
  ),
  propuesta: z.string(),
  prueba_cierre: z.string(),
  revision: z.number(),
  no_reaparece: z.boolean(),
  evidencia: z.array(
    z.object({
      modelo: z.string(),
      registro_id: z.number(),
      referencia: z.string().nullable(),
      fecha: z.string().nullable(),
      importe: decimal.nullable(),
    }),
  ),
  cronologia: z.array(
    z.object({
      fecha: z.string(),
      quien: z.string(),
      tipo: z.string(),
      estado_anterior: z.string().nullable(),
      estado_nuevo: z.string().nullable(),
      motivo: z.string().nullable(),
    }),
  ),
  transiciones: z.array(status),
});
export type FindingDetailData = z.infer<typeof findingDetailSchema>;

/** Materialidad y marco contable del cliente. El importe viaja como cadena decimal. */
export const auditSettingsSchema = z.object({
  materialidad: decimal,
  marco: z.enum(FRAMEWORKS),
  actualizado: z.string().nullable(),
});
export type AuditSettings = z.infer<typeof auditSettingsSchema>;

const bridgeStep = z.object({ id: z.string(), nombre: z.string(), tipo: z.enum(["inicio", "paso", "subtotal", "total"]), valor: decimal });
const workingCapitalLine = z.object({ dias: z.number(), base: decimal, liberacion: decimal });

/** Diagnóstico de negocio: puente de ventas, circulante y equilibrio por empresa, tal como lo da el motor. */
export const diagnosticSchema = z.object({
  periodo_actual: z.object({ desde: z.string(), hasta: z.string() }),
  periodo_anterior: z.object({ desde: z.string(), hasta: z.string() }),
  aviso: z.string(),
  corte: controlsSchema.shape.corte,
  empresas: z.array(
    z.object({
      empresa_id: z.number().nullable(),
      empresa: z.string().nullable(),
      moneda: z.string().nullable(),
      ventas_anterior: decimal,
      ventas_actual: decimal,
      variacion: decimal,
      residuo: decimal,
      puente: z.array(bridgeStep),
      productos_comparables: z.number(),
      productos_total: z.number(),
      productos: z.array(
        z.object({
          producto_id: z.number().nullable(),
          producto: z.string(),
          ventas_anterior: decimal,
          ventas_actual: decimal,
          cantidad_anterior: decimal,
          cantidad_actual: decimal,
          efecto_volumen: decimal,
          efecto_mezcla: decimal,
          efecto_precio: decimal,
        }),
      ),
      circulante: z.object({ base_dias: z.number(), cobro: workingCapitalLine, inventario: workingCapitalLine, pago: workingCapitalLine, notas: z.array(z.string()) }),
      equilibrio: z.object({
        punto_equilibrio: decimal.nullable(),
        motivo: z.string().nullable(),
        costes_fijos: decimal.optional(),
        costes_variables: decimal.optional(),
        tasa_contribucion: decimal.optional(),
        convencion: z.string().optional(),
      }),
    }),
  ),
});
export type Diagnostic = z.infer<typeof diagnosticSchema>;
