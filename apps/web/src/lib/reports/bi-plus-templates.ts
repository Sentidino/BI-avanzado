import { reportSchema, type BiPlusBlock, type ReportConfig, type ReportInput } from "./schema";

/**
 * Plantillas de informe de Sentidiño BI+ (07b). Cada una es configuración JSON que cumple el
 * mismo esquema que cualquier informe: no hay código por plantilla. Las de escenarios esperan a
 * la fase de exportación de escenarios (06f).
 *
 * Decisión: toda plantilla abre con «contexto» (corte y alcance) y cierra con «limitaciones»,
 * para que ninguna conclusión se lea sin saber con qué datos y con qué límites se alcanzó.
 */
type Block = { bloque: BiPlusBlock; titulo: string; familias?: string[]; limite?: number; solo_abiertos?: boolean };

export type BiPlusTemplate = {
  id: string;
  nombre: string;
  /** Para quién y para qué sirve, en una frase. */
  uso: string;
  config: ReportInput;
};

function stack(blocks: Block[], extra: ReportInput["elementos"] = []): ReportInput["elementos"] {
  const result: ReportInput["elementos"] = [];
  let y = 0;
  for (const [index, block] of blocks.entries()) {
    if (index === 1) {
      for (const element of extra) result.push({ ...element, pos: { x: 0, y: y++, w: 12, h: 1 } } as ReportInput["elementos"][number]);
    }
    result.push({
      // El identificador del elemento es un «slug»: sin guiones bajos.
      id: `${block.bloque.replaceAll("_", "-")}${blocks.slice(0, index).some((b) => b.bloque === block.bloque) ? `-${index + 1}` : ""}`,
      tipo: "bi_plus",
      bloque: block.bloque,
      titulo: block.titulo,
      familias: block.familias ?? [],
      limite: block.limite ?? 25,
      solo_abiertos: block.solo_abiertos ?? true,
      pos: { x: 0, y: y++, w: 12, h: 1 },
    });
  }
  return result;
}

const CONTEXT: Block = { bloque: "contexto", titulo: "Contexto y corte" };
const LIMITS: Block = { bloque: "limitaciones", titulo: "Limitaciones" };
const NARRATIVE: Block = { bloque: "narrativa", titulo: "Narrativa para la gerencia" };

function template(id: string, nombre: string, uso: string, periodo: string, blocks: Block[], extra: ReportInput["elementos"] = []): BiPlusTemplate {
  return {
    id,
    nombre,
    uso,
    config: {
      esquema: 1,
      slug: id,
      plantilla: id,
      titulo: nombre,
      descripcion: uso,
      acceso: "lector",
      filtros: { periodo, detalle_fijo: true, dependencias: {} },
      elementos: stack([CONTEXT, ...blocks, LIMITS], extra),
    },
  };
}

const monthlyKpis: ReportInput["elementos"] = [
  {
    id: "cierre-cifras",
    tipo: "kpi",
    titulo: "Cifras del mes",
    grupos: [{ metricas: ["ingresos", "ebitda", "resultado_neto"], aplica: [] }],
    destacado: false,
    pos: { x: 0, y: 0, w: 12, h: 2 },
  },
];

export const BI_PLUS_TEMPLATES: BiPlusTemplate[] = [
  template("auditoria-integral", "Auditoría integral", "Todas las familias de controles, hallazgos abiertos, conciliación fiscal y plan, para dirección y asesoría.", "anio", [
    NARRATIVE,
    { bloque: "cobertura", titulo: "Cobertura de los controles" },
    { bloque: "hallazgos", titulo: "Hallazgos abiertos" },
    { bloque: "conciliacion_fiscal", titulo: "Conciliación fiscal" },
    { bloque: "plan", titulo: "Plan de mejora" },
  ]),
  template(
    "cierre-mensual",
    "Cierre mensual",
    "Qué mirar antes de dar el mes por cerrado: cifras, controles de integridad y de resultados y lo que queda abierto.",
    "mes",
    [
      { bloque: "cobertura", titulo: "Cobertura del cierre", familias: ["integridad", "pyg"] },
      { bloque: "hallazgos", titulo: "Hallazgos que bloquean el cierre", familias: ["integridad", "pyg"] },
    ],
    monthlyKpis,
  ),
  template("auditoria-resultados", "Auditoría de resultados", "Los controles de la cuenta de pérdidas y ganancias y sus hallazgos.", "anio", [
    { bloque: "cobertura", titulo: "Cobertura de resultados", familias: ["pyg"] },
    { bloque: "hallazgos", titulo: "Hallazgos de resultados", familias: ["pyg"] },
  ]),
  template("bancos-y-caja", "Bancos y caja", "Controles de bancos, caja y tesorería con sus hallazgos.", "anio", [
    { bloque: "cobertura", titulo: "Cobertura de bancos y caja", familias: ["bancos", "caja", "tesoreria"] },
    { bloque: "hallazgos", titulo: "Hallazgos de bancos y caja", familias: ["bancos", "caja", "tesoreria"] },
  ]),
  template("clientes-y-proveedores", "Clientes y proveedores", "Controles de cuentas a cobrar y a pagar con sus hallazgos.", "anio", [
    { bloque: "cobertura", titulo: "Cobertura de clientes y proveedores", familias: ["clientes", "proveedores"] },
    { bloque: "hallazgos", titulo: "Hallazgos de clientes y proveedores", familias: ["clientes", "proveedores"] },
  ]),
  template("fiscal-preventivo", "Fiscal preventivo", "Controles fiscales, conciliación con lo declarado y lo que falta para concluir.", "anio", [
    NARRATIVE,
    { bloque: "cobertura", titulo: "Cobertura fiscal", familias: ["fiscal"] },
    { bloque: "conciliacion_fiscal", titulo: "Conciliación con lo declarado" },
    { bloque: "hallazgos", titulo: "Hallazgos fiscales", familias: ["fiscal"] },
  ]),
  template("diagnostico-de-direccion", "Diagnóstico de dirección", "Una página para la dirección: cobertura, lo más grave abierto y el plan en marcha.", "anio", [
    NARRATIVE,
    { bloque: "cobertura", titulo: "Hasta dónde llega el análisis" },
    { bloque: "hallazgos", titulo: "Lo más grave abierto", limite: 10 },
    { bloque: "plan", titulo: "Plan de mejora", limite: 10 },
  ]),
  template("plan-a-90-dias", "Plan a 90 días", "Las acciones del plan de mejora con su responsable, estado y efecto previsto.", "trimestre", [
    NARRATIVE,
    { bloque: "plan", titulo: "Acciones del plan", limite: 50 },
    { bloque: "hallazgos", titulo: "Hallazgos que motivan el plan", limite: 15 },
  ]),
  template("seguimiento-correctivo", "Seguimiento correctivo", "Hallazgos ya tratados y acciones completadas, para comprobar que se ha corregido lo acordado.", "anio", [
    { bloque: "hallazgos", titulo: "Hallazgos en seguimiento", solo_abiertos: false, limite: 50 },
    { bloque: "plan", titulo: "Acciones y su verificación", limite: 50 },
  ]),
];

export function biPlusTemplate(id: string): BiPlusTemplate | undefined {
  return BI_PLUS_TEMPLATES.find((item) => item.id === id);
}

/** Configuración validada de una plantilla; un identificador inexistente se rechaza. */
export function instantiateTemplate(id: string): ReportConfig {
  const found = biPlusTemplate(id);
  if (!found) throw new Error(`La plantilla «${id}» no existe.`);
  return reportSchema.parse(found.config);
}
