import { z } from "zod";

import { ACTION_STATES, CONFIDENCE_LABELS, OBLIGATION_STATE_LABELS, RULE_STATUS_LABELS, TAXES, TERRITORIES, DATA_NEEDS, EFFORTS, FRAMEWORKS, LEVELS, FINDING_STATUS_LABELS, NATURES, SEVERITIES } from "@/lib/bi-plus-labels";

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
  // Null si la sincronización ya no existe (por ejemplo, tras borrar la copia de Odoo).
  sincronizacion_id: z.number().nullable(),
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
const marginRow = z.object({
  id: z.number().nullable(),
  nombre: z.string(),
  ventas: decimal,
  coste: decimal.nullable(),
  margen: decimal.nullable(),
  margen_pct: z.string().nullable(),
  con_coste: z.boolean(),
});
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
      rentabilidad: z.object({
        productos: z.array(marginRow),
        clientes: z.array(marginRow),
        cobertura: z.object({ ventas_empresa: decimal, ventas_con_coste: decimal, porcentaje: z.string().nullable() }),
        notas: z.array(z.string()),
      }),
      circulante: z.object({ base_dias: z.number(), cobro: workingCapitalLine, inventario: workingCapitalLine, pago: workingCapitalLine, notas: z.array(z.string()) }),
      equilibrio: z.object({
        punto_equilibrio: decimal.nullable(),
        margen_seguridad: decimal.optional(),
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

const actionState = z.enum(ACTION_STATES);

/** Acción del plan de mejora con su cuantificación, tal como la calcula el motor. */
export const actionSchema = z.object({
  id: z.number(),
  titulo: z.string(),
  problema: z.string(),
  hipotesis_causal: z.string().nullable(),
  acciones: z.string(),
  hallazgo_id: z.number().nullable(),
  responsable_id: z.string().nullable(),
  responsable: z.string().nullable(),
  vence: z.string().nullable(),
  prioridad: z.enum(LEVELS),
  esfuerzo: z.enum(EFFORTS),
  confianza: z.enum(LEVELS),
  beneficio_bruto_anual: decimal,
  coste_inicial: decimal,
  coste_recurrente_anual: decimal,
  mes_inicio_efecto: z.number().int().min(1).max(12),
  grupo_solape: z.string().nullable(),
  metrica_validacion: z.string().nullable(),
  limitaciones: z.string().nullable(),
  estado: actionState,
  resultado_verificado: decimal.nullable(),
  fecha_verificacion: z.string().nullable(),
  revision: z.number(),
  actualizado: z.string(),
  cuantificacion: z.object({
    meses_efecto_primer_anio: z.string(),
    bruto_primer_anio: decimal,
    coste_primer_anio: decimal,
    neto_primer_anio: decimal,
    neto_anualizado: decimal,
  }),
  transiciones: z.array(actionState),
});
export type ImprovementAction = z.infer<typeof actionSchema>;

const skipped = z.array(z.object({ id: z.number(), titulo: z.string(), grupo: z.string().nullable() }));

export const planSchema = z.object({
  acciones: z.array(actionSchema),
  cartera: z.object({
    previsto: z.object({
      acciones: z.number(),
      sumadas: z.number(),
      no_sumadas_por_solape: skipped,
      bruto_primer_anio: decimal,
      neto_primer_anio: decimal,
      neto_anualizado: decimal,
      coste_inicial: decimal,
    }),
    realizado: z.object({ acciones: z.number(), sumadas: z.number(), no_sumadas_por_solape: skipped, resultado_verificado: decimal }),
    politica: z.string(),
  }),
});
export type ImprovementPlan = z.infer<typeof planSchema>;

/** Perfil fiscal de una empresa desde una fecha. Un valor sin indicar es null: nunca se supone nada. */
export const taxProfileSchema = z.object({
  vigente_desde: z.string().nullable(),
  territorio: z.enum(TERRITORIES).nullable(),
  criterio_caja: z.boolean().nullable(),
  sii: z.boolean().nullable(),
  prorrata: z.boolean().nullable(),
  actualizado: z.string().nullable(),
});
export type TaxProfile = z.infer<typeof taxProfileSchema>;

/** Perfil vigente e historial de cada empresa de Odoo. */
export const taxProfilesSchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string(), vigente: taxProfileSchema.nullable(), historial: z.array(taxProfileSchema) })),
});
export type TaxProfiles = z.infer<typeof taxProfilesSchema>;

export const taxRuleSchema = z.object({
  id: z.number(),
  regla: z.string(),
  version: z.number(),
  jurisdiccion: z.enum(TERRITORIES),
  impuesto: z.enum(TAXES),
  base_legal: z.string().nullable(),
  url_oficial: z.string().nullable(),
  articulo: z.string().nullable(),
  fecha_publicacion: z.string().nullable(),
  vigente_desde: z.string().nullable(),
  vigente_hasta: z.string().nullable(),
  condiciones_entidad: z.string().nullable(),
  excepciones: z.string().nullable(),
  transitorias: z.string().nullable(),
  evidencia_requerida: z.string().nullable(),
  revisor: z.string().nullable(),
  aprobada: z.string().nullable(),
  aprobada_por: z.string().nullable(),
  estado: z.enum(Object.keys(RULE_STATUS_LABELS) as ["draft", "verified", "retired"]),
  actualizado: z.string(),
});
export type TaxRule = z.infer<typeof taxRuleSchema>;

export const fiscalSchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string() })),
  empresa: z.object({ id: z.number(), nombre: z.string() }).nullable(),
  perfil: taxProfileSchema,
  obligaciones: z.array(
    z.object({
      id: z.string(),
      nombre: z.string(),
      impuesto: z.enum(TAXES),
      estado: z.enum(Object.keys(OBLIGATION_STATE_LABELS) as [keyof typeof OBLIGATION_STATE_LABELS, ...(keyof typeof OBLIGATION_STATE_LABELS)[]]),
      motivo: z.string(),
      reglas: z.array(z.string()),
      declaracion: z.enum(["no_cargada", "cargada"]),
      declaraciones: z.number(),
      cumplimiento: z.null(),
      fecha_limite: z.null(),
      fecha_limite_nota: z.string(),
    }),
  ),
  reglas: z.array(taxRuleSchema),
  /** Reglas del catálogo común, que llegan a todos los clientes con el despliegue. */
  reglas_comunes: z.array(
    z.object({
      regla: z.string(),
      version: z.number(),
      jurisdiccion: z.enum(TERRITORIES),
      impuesto: z.enum(TAXES),
      base_legal: z.string(),
      articulo: z.string(),
      url_oficial: z.string(),
      vigente_desde: z.string().nullable(),
      vigente_hasta: z.string().nullable(),
      estado: z.enum(["draft", "verified"]),
      revisor: z.string().nullable(),
      verificado: z.string().nullable(),
      vigente: z.boolean(),
    }),
  ),
});
export type FiscalOverview = z.infer<typeof fiscalSchema>;

const reading = z.enum(["mejora", "empeora", "igual", "neutro", "no_evaluable"]);
export type Reading = z.infer<typeof reading>;
const range = z.object({ desde: z.string(), hasta: z.string() });

/** Tablero «Situación de la empresa»: lo que el motor ya calcula, compuesto para una sola empresa. */
export const situationSchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string(), moneda: z.string().nullable() })),
  empresa: z.object({ id: z.number(), nombre: z.string(), moneda: z.string().nullable() }).nullable(),
  motivo: z.string().nullable(),
  indicadores: z
    .object({
      periodo: range,
      periodo_comparacion: range.nullable(),
      comparacion_completa: z.boolean(),
      primer_apunte: z.string().nullable(),
      bloques: z.array(
        z.object({
          id: z.string(),
          titulo: z.string(),
          indicadores: z.array(
            z.object({
              id: z.string(),
              nombre: z.string(),
              descripcion: z.string(),
              formula: z.string(),
              unidad: z.enum(["moneda", "porcentaje", "dias", "unidades", "veces", "mes", "meses"]),
              sentido: z.enum(["sube_bueno", "sube_malo", "neutro"]),
              foto_actual: z.boolean(),
              valor: decimal.nullable(),
              anterior: decimal.nullable(),
              variacion: decimal.nullable(),
              variacion_pct: decimal.nullable(),
              lectura: reading,
            }),
          ),
        }),
      ),
    })
    .nullable(),
  fiabilidad: z.object({
    ultima_sincronizacion: z.string().nullable(),
    cuadre_correcto: z.boolean(),
    revision: z.object({ fecha: z.string(), cobertura: runSchema.shape.cobertura }).nullable(),
  }),
  atencion: z.object({
    resumen: latestRunSchema.shape.hallazgos,
    total: z.number().optional(),
    principales: findingListSchema.shape.hallazgos,
  }),
  fiscal: z.object({
    territorio: z.enum(TERRITORIES).nullable(),
    obligaciones: z.number(),
    por_estado: z.partialRecord(z.enum(Object.keys(OBLIGATION_STATE_LABELS) as [keyof typeof OBLIGATION_STATE_LABELS, ...(keyof typeof OBLIGATION_STATE_LABELS)[]]), z.number()),
    declaraciones_cargadas: z.number(),
    ejercicio: z.number(),
    /** Controles fiscales de la última revisión. «No probado» y «sin ejecutar» no son conformes. */
    conciliaciones: z.array(z.object({ regla: z.string(), nombre: z.string().nullable(), estado: z.string(), motivo: z.string().nullable(), hallazgos_abiertos: z.number(), importe_abierto: decimal })),
    conciliaciones_resumen: z.object({ conformes: z.number(), con_hallazgos: z.number(), sin_concluir: z.number() }),
    /** Deuda del ejercicio en curso y del anterior. `sin_declarado`: no se sabe lo declarado, no es cero. */
    deuda: z.object({ ejercicios: z.array(z.number()), periodos: z.number(), con_saldo: z.number(), saldo_pendiente: decimal, sin_declarado: z.number() }),
    documentacion_pendiente: z.array(z.object({ id: z.string(), texto: z.string(), enlace: z.string().regex(/^\/[a-z0-9/-]*$/) })),
  }),
});
export type Situation = z.infer<typeof situationSchema>;

const company = z.object({ id: z.number(), nombre: z.string(), moneda: z.string().nullable() });
const evidence = z.object({
  hecho: z.string(),
  nombre: z.string(),
  unidad: z.enum(["moneda", "porcentaje", "dias", "unidades", "booleano"]),
  valor: z.union([decimal, z.boolean()]).nullable(),
  lectura: reading.nullable(),
  motivo: z.string().nullable(),
});
export type Evidence = z.infer<typeof evidence>;

/** Tablero «Mejoras y recomendaciones»: catálogo evaluado por el motor sobre los hechos de una empresa. */
export const recommendationsSchema = z.object({
  empresas: z.array(company),
  empresa: company.nullable(),
  motivo: z.string().nullable(),
  periodo: range.optional(),
  evaluadas: z.number(),
  recomendaciones: z.array(
    z.object({
      id: z.string(),
      rol: z.enum(["consultor", "auditor"]),
      area: z.enum(["resultados", "liquidez", "fiabilidad", "control", "fiscal"]),
      prioridad: z.enum(LEVELS),
      titulo: z.string(),
      por_que: z.string(),
      acciones: z.array(z.string()),
      como_medir: z.string(),
      limitaciones: z.string(),
      enlace: z.string().regex(/^\/[a-z0-9/-]*$/),
      evidencias: z.array(evidence),
      accion_id: z.number().nullable(),
    }),
  ),
  no_evaluables: z.array(z.object({ id: z.string(), titulo: z.string(), motivo: z.string() })),
});
export type Recommendations = z.infer<typeof recommendationsSchema>;

const parameterUnit = z.enum(["porcentaje", "moneda", "dias", "unidades"]);
const parameterOverride = z.object({
  id: z.number(),
  parametro: z.string(),
  empresa_id: z.number().nullable(),
  nombre: z.string().nullable(),
  unidad: parameterUnit.nullable(),
  valor: decimal,
  vigente_desde: z.string(),
  vigente_hasta: z.string().nullable(),
  motivo: z.string(),
  autor: z.string().nullable(),
  creado: z.string(),
});

/** Parámetros fiscales de una empresa: el del catálogo común y el ajuste manual del cliente. */
export const taxParametersSchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string() })),
  empresa: z.object({ id: z.number(), nombre: z.string() }).nullable(),
  version_catalogo: z.number(),
  territorio: z.enum(TERRITORIES).nullable(),
  parametros: z.array(
    z.object({
      id: z.string(),
      impuesto: z.enum(TAXES),
      nombre: z.string(),
      unidad: parameterUnit,
      catalogo: z
        .object({
          valor: decimal,
          estado: z.enum(["draft", "verified"]),
          base_legal: z.string(),
          articulo: z.string(),
          // Solo fuentes oficiales: nunca se enlaza a otra cosa.
          url_oficial: z.string().regex(/^https:\/\/(www\.boe\.es|sede\.agenciatributaria\.gob\.es)\//),
          vigente_desde: z.string().nullable(),
          vigente_hasta: z.string().nullable(),
          notas: z.string().nullable(),
          revisor: z.string().nullable(),
          verificado: z.string().nullable(),
          utilizable: z.boolean(),
        })
        .nullable(),
      ajuste: parameterOverride.nullable(),
      /** Valor que se usa para calcular; null si ninguno es utilizable. */
      valor_aplicado: decimal.nullable(),
      origen: z.enum(["cliente", "catalogo"]).nullable(),
    }),
  ),
  ajustes: z.array(parameterOverride),
});
export type TaxParameters = z.infer<typeof taxParametersSchema>;

export const DECLARATION_MODELS = ["111", "115", "190", "200", "202", "303", "347", "349", "390"] as const;
const box = z.object({ casilla: z.string(), importe: decimal });
const declaration = z.object({
  id: z.number(),
  empresa_id: z.number(),
  modelo: z.string(),
  ejercicio: z.number(),
  periodo: z.string(),
  tipo: z.enum(["original", "sustitutiva", "complementaria"]),
  alcance: z.enum(["completa", "incremental"]),
  fecha_presentacion: z.string(),
  justificante: z.string().nullable(),
  version_formulario: z.string().nullable(),
  origen: z.enum(["manual", "documento"]),
  notas: z.string().nullable(),
  cargada_por: z.string().nullable(),
  creado: z.string(),
  anulada: z.boolean(),
  motivo_anulacion: z.string().nullable(),
  casillas: z.array(box),
});
export type TaxDeclaration = z.infer<typeof declaration>;

/** Declaraciones de una empresa y un ejercicio, con la versión eficaz de cada periodo. */
export const declarationsSchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string() })),
  empresa: z.object({ id: z.number(), nombre: z.string() }).nullable(),
  ejercicio: z.number(),
  modelos: z.array(z.string()),
  periodos: z.array(
    z.object({
      modelo: z.string(),
      periodo: z.string(),
      /** null: todas anuladas; lo declarado vuelve a ser desconocido. */
      vigente: z
        .object({
          declaracion_id: z.number(),
          tipo: z.enum(["original", "sustitutiva", "complementaria"]),
          fecha_presentacion: z.string(),
          justificante: z.string().nullable(),
          version_formulario: z.string().nullable(),
          composicion: z.array(z.number()),
          casillas: z.array(box),
        })
        .nullable(),
      historial: z.array(declaration),
    }),
  ),
});
export type TaxDeclarations = z.infer<typeof declarationsSchema>;

/** Qué casillas de cada modelo suman cada concepto que se concilia. Las indica el cliente. */
export const boxMapsSchema = z.object({
  mapas: z.array(
    z.object({
      modelo: z.string(),
      concepto: z.string(),
      descripcion: z.string(),
      etiqueta: z.string(),
      /** Retenciones: también hay que indicar qué cuentas del libro se comparan. */
      necesita_cuentas: z.boolean(),
      historial: z.array(z.object({ vigente_desde: z.string(), casillas: z.array(z.string()), cuentas: z.array(z.string()).nullable(), actualizado: z.string() })),
    }),
  ),
});
export type BoxMaps = z.infer<typeof boxMapsSchema>;

const taxAdjustment = z.object({
  id: z.number(),
  empresa_id: z.number(),
  ejercicio: z.number(),
  tipo: z.enum(["ajuste_base", "pago_a_cuenta"]),
  concepto: z.string(),
  importe: decimal,
  soporte: z.string(),
  creado_por: z.string().nullable(),
  creado: z.string(),
  anulado: z.boolean(),
  motivo_anulacion: z.string().nullable(),
});
export type TaxAdjustment = z.infer<typeof taxAdjustment>;

/** Puente del resultado contable al importe a ingresar del impuesto sobre sociedades. */
export const corporateBridgeSchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string() })),
  empresa: z.object({ id: z.number(), nombre: z.string() }).nullable(),
  ejercicio: z.number(),
  motivo: z.string().nullable(),
  /** null: no hay puente (sin empresa, territorio, régimen foral o sin resultado publicado). */
  puente: z
    .object({
      periodo: range,
      resultado_contable: decimal,
      impuesto_contabilizado: decimal,
      ajustes: z.array(taxAdjustment),
      total_ajustes: decimal,
      base_imponible: decimal,
      tipo: z.object({ valor: decimal.nullable(), origen: z.enum(["cliente", "catalogo"]).nullable(), motivo: z.string().nullable() }),
      /** null sin tipo verificado ni ajuste del cliente: no se evalúa, no se supone. */
      cuota: decimal.nullable(),
      pagos_a_cuenta: z.array(taxAdjustment),
      total_pagos: decimal,
      a_ingresar: decimal.nullable(),
      notas: z.array(z.string()),
    })
    .nullable(),
  historial: z.array(taxAdjustment),
});
export type CorporateBridge = z.infer<typeof corporateBridgeSchema>;

const debtEvent = z.object({
  id: z.number(),
  empresa_id: z.number(),
  modelo: z.string(),
  ejercicio: z.number(),
  periodo: z.string(),
  tipo: z.enum(["pago", "compensacion", "aplazamiento", "ajuste"]),
  fecha: z.string(),
  importe: decimal,
  referencia: z.string(),
  evidencia: z.string(),
  estado: z.enum(["acreditado", "pendiente"]),
  vence_nuevo: z.string().nullable(),
  apunte_banco_id: z.number().nullable(),
  registrado_por: z.string().nullable(),
  creado: z.string(),
  anulado: z.boolean(),
  motivo_anulacion: z.string().nullable(),
});
export type DebtEvent = z.infer<typeof debtEvent>;

/** Deuda de cada declaración: declarado, pagado, compensado, pendiente de acreditar y aplazado. */
export const taxDebtSchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string() })),
  empresa: z.object({ id: z.number(), nombre: z.string() }).nullable(),
  ejercicio: z.number(),
  deudas: z.array(
    z.object({
      modelo: z.string(),
      periodo: z.string(),
      /** null: no se sabe lo que se declaró a ingresar; nunca un cero. */
      declarado: decimal.nullable(),
      motivo: z.string().nullable(),
      pagado: decimal,
      compensado: decimal,
      pendiente_de_acreditar: decimal,
      ajustes: decimal,
      aplazamiento: z.object({ importe: decimal, vence_nuevo: z.string() }).nullable(),
      saldo: decimal.nullable(),
      estado: z.enum(["saldada", "pendiente", "exceso", "sin_deuda", "sin_declarado"]),
      eventos: z.array(debtEvent),
    }),
  ),
});
export type TaxDebt = z.infer<typeof taxDebtSchema>;

const controlState = z.enum(["conforme", "incidencia", "revision", "no_probado", "no_aplica", "sin_ejecutar"]);

/** Situación fiscal de una empresa y un ejercicio: declaraciones, deuda, controles y lo que falta. */
export const fiscalSummarySchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string() })),
  empresa: z.object({ id: z.number(), nombre: z.string() }).nullable(),
  ejercicio: z.number(),
  perfil: taxProfileSchema.nullable(),
  periodos: z.array(
    z.object({
      modelo: z.string(),
      periodo: z.string(),
      /** null: todas las declaraciones del periodo están anuladas. */
      declaracion: z.object({ tipo: z.enum(["original", "sustitutiva", "complementaria"]), fecha_presentacion: z.string(), justificante: z.string().nullable(), versiones: z.number() }).nullable(),
      /** null: no se sabe lo declarado a ingresar; nunca un cero. */
      deuda: z.object({ estado: z.enum(["saldada", "pendiente", "exceso", "sin_deuda"]), declarado: decimal.nullable(), saldo: decimal.nullable(), pendiente_de_acreditar: decimal }).nullable(),
    }),
  ),
  controles: z.array(z.object({ regla: z.string(), nombre: z.string().nullable(), estado: controlState, motivo: z.string().nullable(), hallazgos_abiertos: z.number(), importe_abierto: decimal })),
  revision: z.object({ id: z.number(), fecha: z.string() }).nullable().optional(),
  /** Lo que impide concluir, en el orden en que conviene resolverlo, con el enlace a donde se resuelve. */
  faltan: z.array(z.object({ id: z.string(), texto: z.string(), enlace: z.string().regex(/^\/[a-z0-9/-]*$/) })),
  nota: z.string().optional(),
});
export type FiscalSummary = z.infer<typeof fiscalSummarySchema>;

/** Pistas de aplicabilidad territorial y de régimen según los impuestos que usan los datos (05c). */
export const applicabilitySchema = z.object({
  empresas: z.array(z.object({ id: z.number(), nombre: z.string() })),
  empresa: z.object({ id: z.number(), nombre: z.string() }).nullable(),
  territorio: z.string().nullable(),
  impuestos: z.array(
    z.object({
      impuesto_id: z.number(),
      nombre: z.string().nullable(),
      uso: z.string().nullable(),
      grupo: z.string().nullable(),
      clases: z.array(z.string()),
      lineas: z.number(),
      documentos: z.number(),
      primera: z.string().nullable(),
      ultima: z.string().nullable(),
    }),
  ),
  senales: z.array(z.object({ codigo: z.string(), nivel: z.enum(["info", "aviso", "alto"]), titulo: z.string(), detalle: z.string(), evidencia: z.array(z.string()) })),
  sector: z.object({ estado: z.string(), motivo: z.string() }),
  nota: z.string(),
});
export type Applicability = z.infer<typeof applicabilitySchema>;

const causeNode = z.object({
  id: z.string(),
  nombre: z.string(),
  valor: decimal,
  productos: z.array(z.object({ producto_id: z.number().nullable(), producto: z.string(), valor: decimal })),
  hipotesis: z.array(z.string()),
  falta_evidencia: z.array(z.string()),
});

/** Puente de margen por coste unitario y árbol de causas de cada empresa (04d). */
export const marginBridgeSchema = z.object({
  periodo_actual: z.object({ desde: z.string(), hasta: z.string() }),
  corte: controlsSchema.shape.corte,
  empresas: z.array(
    z.object({
      empresa_id: z.number().nullable(),
      empresa: z.string().nullable(),
      moneda: z.string().nullable(),
      margen_anterior: decimal,
      margen_actual: decimal,
      variacion: decimal,
      residuo: decimal,
      puente: z.array(bridgeStep),
      arbol: z.object({ id: z.string(), nombre: z.string(), valor: decimal, hijos: z.array(causeNode) }),
      productos_comparables: z.number(),
      productos_total: z.number(),
      productos: z.array(
        z.object({
          producto_id: z.number().nullable(),
          producto: z.string(),
          margen_anterior: decimal,
          margen_actual: decimal,
          precio_unitario_anterior: decimal,
          precio_unitario_actual: decimal,
          coste_unitario_anterior: decimal,
          coste_unitario_actual: decimal,
          efecto_volumen: decimal,
          efecto_mezcla: decimal,
          efecto_precio: decimal,
          efecto_coste_unitario: decimal,
        }),
      ),
      cobertura: z.object({ ventas_actual: decimal, ventas_con_coste: decimal, porcentaje: z.string().nullable() }),
      notas: z.array(z.string()),
    }),
  ),
});
export type MarginBridge = z.infer<typeof marginBridgeSchema>;

const monthly = z.record(z.string(), z.array(decimal));
const scenarioResults = z.object({
  meses: z.array(z.string()),
  pyg: monthly,
  balance: monthly,
  caja: monthly,
  anual: z.object({ periodos: z.array(z.string()), meses_por_periodo: z.array(z.number()), pyg: monthly, balance: monthly, caja: monthly }),
  metricas: z.object({
    ebitda_horizonte: decimal,
    resultado_horizonte: decimal,
    flujo_horizonte: decimal,
    inversion_horizonte: decimal.optional(),
    financiacion_horizonte: decimal.optional(),
    intereses_horizonte: decimal.optional(),
    deuda_nueva_final: decimal.optional(),
    caja_minima: decimal,
    mes_caja_minima: z.string(),
    primer_deficit: z.string().nullable(),
    deficit_maximo: decimal.nullable(),
  }),
  alertas: z.array(z.object({ codigo: z.string(), texto: z.string() })),
  supuestos: z.array(z.object({ campo: z.string(), valor: z.string().nullable(), unidad: z.string(), origen: z.string(), nota: z.string() })),
  ritmo_base: z.object({ meses: z.array(z.string()), ventas_mensuales: decimal, margen_bruto_pct: decimal }),
  cuadre: z.object({ balance_diferencia_maxima: decimal, caja_directa_indirecta_diferencia_maxima: decimal }),
});

const scenarioBase = z.object({ id: z.number(), empresa_id: z.number(), nombre: z.string(), corte: z.string(), moneda: z.string().nullable(), hash: z.string(), creado: z.string() });

/** Bases congeladas de escenarios (06a). */
export const scenarioBasesSchema = z.object({ bases: z.array(scenarioBase), etiqueta: z.string() });
export type ScenarioBases = z.infer<typeof scenarioBasesSchema>;

export const scenarioListSchema = z.object({
  escenarios: z.array(z.object({ id: z.number(), nombre: z.string(), creado: z.string(), base: z.object({ id: z.number(), nombre: z.string(), corte: z.string() }), empresa_id: z.number(), version: z.number(), etiqueta: z.string() })),
  etiqueta: z.string(),
});
export type ScenarioList = z.infer<typeof scenarioListSchema>;

/** Escenario con su última versión y sus resultados, calculados por el motor. */
export const scenarioDetailSchema = z.object({
  id: z.number(),
  nombre: z.string(),
  creado: z.string(),
  etiqueta: z.string(),
  base: scenarioBase,
  datos_posteriores: z.boolean(),
  version: z.object({ numero: z.number(), hash_inputs: z.string(), modelo_version: z.string(), horizonte: z.number(), calculado: z.string(), motivo: z.string().nullable(), es_ultima: z.boolean(), total: z.number() }),
  sin_cambios: z.boolean().optional(),
  supuestos: z.record(z.string(), z.unknown()),
  resultados: scenarioResults,
  limitaciones: z.array(z.string()),
});
export type ScenarioDetail = z.infer<typeof scenarioDetailSchema>;

export const scenarioVersionsSchema = z.object({
  versiones: z.array(z.object({ numero: z.number(), hash_inputs: z.string(), modelo_version: z.string(), horizonte: z.number(), motivo: z.string().nullable(), calculado: z.string() })),
});
export type ScenarioVersions = z.infer<typeof scenarioVersionsSchema>;

/** Comparación de 2 a 3 versiones de escenarios de la misma base, a un horizonte común. */
export const scenarioCompareSchema = z.object({
  etiqueta: z.string(),
  base: z.object({ id: z.number(), nombre: z.string(), corte: z.string() }).passthrough(),
  horizonte_comun: z.number(),
  meses: z.array(z.string()),
  metricas: z.array(z.object({ id: z.string(), nombre: z.string() })),
  columnas: z.array(
    z.object({
      id: z.number(),
      nombre: z.string(),
      version: z.number(),
      hash_inputs: z.string(),
      horizonte: z.number(),
      supuestos: z.record(z.string(), z.unknown()),
      metricas: z.record(z.string(), decimal),
      diferencia: z.record(z.string(), decimal),
      mes_caja_minima: z.string(),
      primer_deficit: z.string().nullable(),
      serie_caja: z.array(decimal),
      serie_resultado: z.array(decimal),
    }),
  ),
  supuestos_que_difieren: z.array(z.string()),
  nota: z.string(),
});
export type ScenarioCompare = z.infer<typeof scenarioCompareSchema>;

/** Variables y métricas de la sensibilidad de escenarios (las mismas que valida el motor). */
export const SENSITIVITY_VARIABLES = {
  crecimiento_ventas_pct: "Crecimiento mensual de ventas",
  margen_bruto_pct: "Margen bruto",
  personal_variacion_pct: "Variación del gasto de personal",
  otros_gastos_variacion_pct: "Variación de otros gastos",
  dias_cobro: "Días de cobro",
  dias_pago: "Días de pago",
  tipo_impuesto_pct: "Tipo de impuesto sobre el BAI positivo",
} as const;
export const SENSITIVITY_METRICS = {
  resultado_horizonte: "Resultado del horizonte",
  ebitda_horizonte: "EBITDA del horizonte",
  flujo_horizonte: "Flujo de caja del horizonte",
  caja_minima: "Caja mínima",
} as const;

const sensitivityAxis = z.object({ campo: z.string(), nombre: z.string(), unidad: z.string(), centro: z.string(), valores: z.array(z.string()) });
const tornadoSide = z.object({ valor: z.string(), metrica: decimal.nullable(), diferencia: decimal.nullable() });

/** Matriz de sensibilidad de 1 o 2 variables y tornado, calculados por el motor al pedirlos. */
export const scenarioSensitivitySchema = z.object({
  etiqueta: z.string(),
  escenario: z.object({ id: z.number(), nombre: z.string() }),
  version: z.number(),
  hash_inputs: z.string(),
  metrica: z.object({ id: z.string(), nombre: z.string() }),
  valor_del_escenario: decimal,
  x: sensitivityAxis,
  y: sensitivityAxis.nullable(),
  celdas: z.array(z.array(decimal.nullable())),
  tornado: z.array(z.object({ campo: z.string(), nombre: z.string(), bajo: tornadoSide, alto: tornadoSide, amplitud: decimal.nullable() })),
  notas: z.array(z.string()),
});
export type ScenarioSensitivity = z.infer<typeof scenarioSensitivitySchema>;
