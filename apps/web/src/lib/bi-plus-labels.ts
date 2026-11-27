/**
 * Vocabulario de Sentidiño BI+ (documento 03 de la especificación). Solo textos y tipos: lo usan el
 * servidor y el navegador. El estado de un control nunca se deduce del color: cada etiqueta va
 * con su icono y su texto.
 */

/** Qué datos necesita un control para poder ejecutarse (inventario de la fase 01). */
export const DATA_NEEDS = ["disponibles", "parciales", "sincronizar", "externos"] as const;
export type DataNeed = (typeof DATA_NEEDS)[number];

export const DATA_NEED_LABELS: Record<DataNeed, string> = {
  disponibles: "Datos disponibles",
  parciales: "Datos parciales",
  sincronizar: "Falta copiar de Odoo",
  externos: "Necesita documento externo",
};

export const DATA_NEED_HELP: Record<DataNeed, string> = {
  disponibles: "Se puede calcular con lo que ya se copia de Odoo.",
  parciales: "Solo como aproximación o revisión: la conclusión queda limitada.",
  sincronizar: "Falta copiar un modelo de Odoo, siempre en solo lectura.",
  externos: "Necesita un documento que no está en Odoo: extracto, declaración, arqueo…",
};

/**
 * Resultado de un control en una ejecución. «no_disponible» es el de un control aún no
 * implementado: nunca cuenta como conforme.
 */
export const CONTROL_STATES = ["conforme", "incidencia", "revision", "no_probado", "no_aplica", "no_disponible"] as const;
export type ControlState = (typeof CONTROL_STATES)[number];

export const CONTROL_STATE_LABELS: Record<ControlState, string> = {
  conforme: "Conforme",
  incidencia: "Con incidencia",
  revision: "En revisión",
  no_probado: "No probado",
  no_aplica: "No aplica",
  no_disponible: "No disponible todavía",
};

export const SEVERITIES = ["critica", "alta", "media", "leve"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const SEVERITY_LABELS: Record<Severity, string> = {
  critica: "Crítica",
  alta: "Alta",
  media: "Media",
  leve: "Leve",
};

/** Naturaleza de un hallazgo: el sistema distingue un error confirmado de una anomalía por revisar. */
export const NATURES = ["error_confirmado", "anomalia", "mejora", "tecnica"] as const;
export type Nature = (typeof NATURES)[number];

export const NATURE_LABELS: Record<Nature, string> = {
  error_confirmado: "Error confirmado",
  anomalia: "Anomalía pendiente de revisión",
  mejora: "Oportunidad de mejora",
  tecnica: "Incidencia técnica",
};

export const CONFIDENCE_LABELS = { alta: "Alta", media: "Media", baja: "Baja" } as const;
export type Confidence = keyof typeof CONFIDENCE_LABELS;

/** Ciclo de vida de un hallazgo (documento 03, «Modelo de hallazgo y workflow»). */
export const FINDING_STATUS_LABELS = {
  abierto: "Abierto",
  en_revision: "En revisión",
  confirmado: "Confirmado",
  descartado: "Descartado con motivo",
  accion_pendiente: "Acción pendiente",
  pendiente_verificacion: "Pendiente de verificación",
  cerrado: "Cerrado y verificado",
} as const;
export type FindingStatus = keyof typeof FINDING_STATUS_LABELS;

/** Marco contable del cliente: lo usan los controles para saber qué plan de cuentas esperar. */
export const FRAMEWORKS = ["pgc", "pgc_pymes", "niif"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

export const FRAMEWORK_LABELS: Record<Framework, string> = {
  pgc: "Plan General de Contabilidad",
  pgc_pymes: "PGC para pymes",
  niif: "NIIF",
};

/** Plan de mejora (documento 04): estados, niveles y vocabulario de una acción. */
export const ACTION_STATES = ["propuesta", "aprobada", "en_curso", "completada", "verificada", "descartada"] as const;
export type ActionState = (typeof ACTION_STATES)[number];

export const ACTION_STATE_LABELS: Record<ActionState, string> = {
  propuesta: "Propuesta",
  aprobada: "Aprobada",
  en_curso: "En curso",
  completada: "Completada",
  verificada: "Verificada",
  descartada: "Descartada",
};

export const LEVELS = ["alta", "media", "baja"] as const;
export const LEVEL_LABELS: Record<(typeof LEVELS)[number], string> = { alta: "Alta", media: "Media", baja: "Baja" };
export const EFFORTS = ["bajo", "medio", "alto"] as const;
export const EFFORT_LABELS: Record<(typeof EFFORTS)[number], string> = { bajo: "Bajo", medio: "Medio", alto: "Alto" };

/** Territorio fiscal del cliente: decide qué ramas de reglas pueden aplicarse. */
export const TERRITORIES = ["peninsula_baleares", "canarias", "ceuta_melilla", "alava", "bizkaia", "gipuzkoa", "navarra"] as const;
export type Territory = (typeof TERRITORIES)[number];

export const TERRITORY_LABELS: Record<Territory, string> = {
  peninsula_baleares: "Península y Baleares",
  canarias: "Canarias",
  ceuta_melilla: "Ceuta y Melilla",
  alava: "Álava (régimen foral)",
  bizkaia: "Bizkaia (régimen foral)",
  gipuzkoa: "Gipuzkoa (régimen foral)",
  navarra: "Navarra (régimen foral)",
};

export const TAXES = ["iva", "is", "retenciones", "irpf", "otros"] as const;
export type Tax = (typeof TAXES)[number];
export const TAX_LABELS: Record<Tax, string> = { iva: "IVA", is: "Impuesto sobre sociedades", retenciones: "Retenciones", irpf: "IRPF", otros: "Otros" };

export const OBLIGATION_STATE_LABELS = {
  pendiente: "Pendiente de configurar",
  no_aplica_regla_estatal: "No aplica regla estatal",
  sin_regla_verificada: "Sin regla verificada",
  aplicable: "Regla verificada y vigente",
} as const;
export type ObligationState = keyof typeof OBLIGATION_STATE_LABELS;

export const RULE_STATUS_LABELS = { draft: "Borrador", verified: "Verificada", retired: "Retirada" } as const;
export type RuleStatus = keyof typeof RULE_STATUS_LABELS;

/** Familias de controles del catálogo, para elegirlas en un informe. */
export const CONTROL_FAMILY_LABELS: Record<string, string> = {
  integridad: "Integridad contable",
  pyg: "Pérdidas y ganancias",
  balance: "Balance",
  bancos: "Bancos",
  caja: "Caja",
  tesoreria: "Tesorería",
  clientes: "Clientes",
  proveedores: "Proveedores",
  fiscal: "Fiscal",
};
