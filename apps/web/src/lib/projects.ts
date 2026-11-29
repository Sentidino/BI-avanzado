import "server-only";

import { z } from "zod";

import { selectedCompany } from "@/lib/company";
import { EngineError, engineFetch } from "@/lib/engine";
import { currentScope, requireModuleData } from "@/lib/scope";

/** Importes y porcentajes viajan como cadenas decimales (con signo): solo se convierten a número al dibujar. */
const amount = z.string().regex(/^-?\d+(\.\d+)?$/);
const nullableAmount = amount.nullable();

const costType = z.object({ tipo: z.string(), nombre: z.string(), importe: amount });

const project = z.object({
  /** `p-12`: proyecto de Odoo. `c-7`: cuenta analítica con cliente y sin proyecto. */
  id: z.string(),
  origen: z.enum(["proyecto", "cuenta_analitica"]),
  odoo_id: z.number(),
  nombre: z.string(),
  cuenta_analitica_id: z.number().nullable(),
  cliente_id: z.number().nullable(),
  cliente: z.string().nullable(),
  responsable_id: z.number().nullable(),
  responsable: z.string().nullable(),
  inicio: z.string().nullable(),
  fin: z.string().nullable(),
  fase: z.string().nullable(),
  estado_odoo: z.string().nullable(),
  horas_asignadas: nullableAmount,
  activo: z.boolean(),
});

const portfolioRow = project.extend({
  ingresos: amount,
  costes: amount,
  costes_por_tipo: z.array(costType),
  margen: nullableAmount,
  margen_pct: nullableAmount,
  excluido: amount,
  evaluable: z.boolean(),
  apuntes: z.number(),
  vendido: nullableAmount,
  pedidos: z.number(),
  pendiente_de_facturar: nullableAmount,
  horas_realizadas: amount,
  cuenta_compartida: z.boolean(),
  sin_cuenta_analitica: z.boolean(),
  url_odoo: z.string().nullable(),
});

const portfolioSchema = z.object({
  hasta: z.string().nullable(),
  totales: z.object({
    ingresos: amount,
    costes: amount,
    costes_por_tipo: z.array(costType),
    margen: nullableAmount,
    margen_pct: nullableAmount,
    excluido: amount,
    evaluable: z.boolean(),
    apuntes: z.number(),
    proyectos: z.number(),
  }),
  proyectos: z.array(portfolioRow),
  notas: z.array(z.string()),
});

const alert = z.object({
  codigo: z.string(),
  gravedad: z.enum(["critica", "aviso", "info"]),
  titulo: z.string(),
  detalle: z.string(),
  valor: z.union([z.string(), z.number()]).nullable(),
  umbral: z.union([z.string(), z.number()]).nullable(),
});

const thresholds = z.object({
  margen_minimo_pct: amount,
  retraso_dias: z.number(),
  sobrecoste_pct: amount,
  personalizados: z.boolean(),
  actualizado: z.string().nullable(),
});

const alertsSchema = z.object({
  hoy: z.string(),
  resumen: z.object({ critica: z.number(), aviso: z.number(), info: z.number() }),
  proyectos_con_alertas: z.number(),
  proyectos: z.array(
    z.object({
      proyecto_id: z.string(),
      proyecto: z.string(),
      cliente: z.string().nullable(),
      responsable: z.string().nullable(),
      gravedad: z.enum(["critica", "aviso", "info"]),
      alertas: z.array(alert),
      url_odoo: z.string().nullable(),
    }),
  ),
  umbrales: thresholds,
});

const detailProject = project.extend({ url_odoo: z.string().nullable(), url_cuenta_analitica: z.string().nullable() });

const detailSchema = z.object({
  hasta: z.string().nullable(),
  proyecto: detailProject,
  economia: z.object({
    ingresos: amount,
    costes: amount,
    costes_por_tipo: z.array(costType),
    margen: nullableAmount,
    margen_pct: nullableAmount,
    excluido: amount,
    evaluable: z.boolean(),
    apuntes: z.number(),
    vendido: nullableAmount,
    pendiente_de_facturar: nullableAmount,
    comprometido: nullableAmount,
    horas_realizadas: amount,
  }),
  por_empresa: z.array(
    z.object({
      empresa_id: z.number().nullable(),
      /** Apuntes sin empresa asignada en Odoo. */
      empresa: z.string().nullable(),
      ingresos: amount,
      costes: amount,
      costes_por_tipo: z.array(costType),
      margen: nullableAmount,
      margen_pct: nullableAmount,
    }),
  ),
  por_mes: z.array(
    z.object({
      mes: z.string(),
      ingresos: amount,
      costes: amount,
      ingresos_acumulados: amount,
      costes_acumulados: amount,
      margen_acumulado: amount,
    }),
  ),
  pedidos: z.array(z.object({ id: z.number(), nombre: z.string(), fecha: z.string().nullable(), empresa: z.string().nullable(), importe: amount, facturado_segun_pedido: nullableAmount, url_odoo: z.string().nullable() })),
  compras_comprometidas: z.array(z.object({ id: z.number(), nombre: z.string(), proveedor: z.string().nullable(), empresa: z.string().nullable(), pendiente: amount, url_odoo: z.string().nullable() })),
  avisos: z.array(z.string()),
});

const progressSchema = z.object({
  proyecto: detailProject,
  umbrales: thresholds,
  avance: z.object({
    referencia_pct: nullableAmount,
    referencia_base: z.string().nullable(),
    por_tareas_pct: nullableAmount,
    ponderacion_tareas: z.string().nullable(),
    por_horas_pct: nullableAmount,
    por_hitos_pct: nullableAmount,
    declarado: z.object({ titulo: z.string().nullable(), estado: z.string().nullable(), avance_pct: z.number().nullable(), fecha: z.string().nullable(), autor: z.string().nullable() }).nullable(),
    medidas_discrepan: z.boolean(),
    tareas: z.object({ hechas: z.number(), abiertas: z.number(), canceladas: z.number(), total: z.number() }),
    horas: z.object({ asignadas: nullableAmount, realizadas: amount, restantes: nullableAmount, sobreconsumo: nullableAmount }),
  }),
  plazo: z.object({
    inicio: z.string().nullable(),
    fin: z.string().nullable(),
    avance_esperado_pct: nullableAmount,
    desfase_puntos: nullableAmount,
    dias_hasta_fin: z.number().nullable(),
    dias_de_retraso: z.number(),
  }),
  hitos: z.object({
    cumplidos: z.number(),
    total: z.number(),
    vencidos: z.number(),
    proximo: z.object({ nombre: z.string(), fecha: z.string() }).nullable(),
    lista: z.array(z.object({ id: z.number(), nombre: z.string(), fecha_limite: z.string().nullable(), cumplido: z.boolean(), cumplido_el: z.string().nullable(), vencido: z.boolean(), url_odoo: z.string().nullable() })),
  }),
  tareas_vencidas: z.object({
    total: z.number(),
    lista: z.array(z.object({ id: z.number(), nombre: z.string(), dias_de_retraso: z.number(), horas_asignadas: nullableAmount, url_odoo: z.string().nullable() })),
  }),
  alertas: z.array(alert),
  gravedad: z.enum(["critica", "aviso", "info"]).nullable(),
});

const budgetPlan = z.object({
  fuente: z.string(),
  ingresos: nullableAmount,
  personal: nullableAmount,
  compras: nullableAmount,
  otros: nullableAmount,
  horas: nullableAmount,
  costes: nullableAmount,
  margen: nullableAmount,
  margen_pct: nullableAmount,
  completo: z.boolean(),
  faltan: z.array(z.string()),
  notas: z.array(z.string()),
});

const deviationsSchema = z.object({
  proyecto: detailProject,
  presupuesto: budgetPlan,
  avance_referencia_pct: nullableAmount,
  avance_esperado_pct: nullableAmount,
  valor_ganado: z.object({
    presupuesto_costes: nullableAmount,
    valor_ganado: nullableAmount,
    valor_planificado: nullableAmount,
    coste_real: amount,
    desviacion_de_coste: nullableAmount,
    desviacion_de_plazo: nullableAmount,
    indice_de_coste: nullableAmount,
    indice_de_plazo: nullableAmount,
    coste_previsto_al_cierre: nullableAmount,
    coste_pendiente: nullableAmount,
    desviacion_al_cierre: nullableAmount,
    estimable: z.boolean(),
  }),
  por_tipo: z.array(z.object({ tipo: z.string(), nombre: z.string(), presupuesto: amount, ganado: amount, real: amount, desviacion: amount })),
  facturacion_frente_a_avance: z.object({ trabajo_hecho: nullableAmount, facturado: amount, diferencia: nullableAmount }),
  margen: z.object({
    teorico: nullableAmount,
    teorico_pct: nullableAmount,
    real_hoy: nullableAmount,
    real_hoy_pct: nullableAmount,
    previsto_al_cierre: nullableAmount,
    previsto_al_cierre_pct: nullableAmount,
    desviacion: nullableAmount,
  }),
  curva: z.array(z.object({ mes: z.string(), coste_previsto: nullableAmount, ingreso_previsto: nullableAmount, coste_real: nullableAmount, ingreso_real: nullableAmount })),
  notas: z.array(z.string()),
  hipotesis: z.array(z.string()),
});

export type Severity = "critica" | "aviso" | "info";
export type ProjectPortfolio = z.infer<typeof portfolioSchema>;
export type PortfolioProject = z.infer<typeof portfolioRow>;
export type ProjectAlerts = z.infer<typeof alertsSchema>;
export type ProjectDetail = z.infer<typeof detailSchema>;
export type ProjectProgress = z.infer<typeof progressSchema>;
export type ProjectDeviations = z.infer<typeof deviationsSchema>;
export type ProjectThresholds = z.infer<typeof thresholds>;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto datos de proyectos con formato inesperado.");
  return parsed.data;
}

/**
 * Parámetros de ámbito: quien solo ve su cartera comercial ve los proyectos de los que es
 * responsable en Odoo, y con varias empresas se ve solo la parte de la seleccionada. Se aplica
 * aquí, no en la página, para que ninguna pantalla se lo salte.
 */
async function scopeParams(tenantId: string): Promise<URLSearchParams> {
  await requireModuleData("finanzas");
  const scope = await currentScope();
  const params = new URLSearchParams();
  if (scope.comercial) params.set("responsable", String(scope.comercial));
  // Con varias empresas, solo la parte de la seleccionada: sus apuntes, sus pedidos y sus proyectos.
  const company = await selectedCompany(tenantId);
  if (company !== null) params.set("empresa", String(company));
  return params;
}

const withQuery = (path: string, params: URLSearchParams) => (params.size ? `${path}?${params}` : path);

/** Cartera de proyectos con su economía real acumulada. */
export async function getProjectPortfolio(tenantId: string): Promise<ProjectPortfolio> {
  return parse(portfolioSchema, await engineFetch(withQuery("/proyectos", await scopeParams(tenantId)), { tenantId, timeoutMs: 30_000 }));
}

/** Alertas de todos los proyectos visibles frente a los umbrales del cliente. */
export async function getProjectAlerts(tenantId: string): Promise<ProjectAlerts> {
  return parse(alertsSchema, await engineFetch(withQuery("/proyectos/alertas", await scopeParams(tenantId)), { tenantId, timeoutMs: 60_000 }));
}

/** Una consulta de la ficha: el motor responde 404 si el proyecto no existe o no es del usuario. */
async function projectCall<T>(schema: z.ZodType<T>, tenantId: string, key: string, suffix: string): Promise<T | null> {
  if (!/^[pc]-\d{1,12}$/.test(key)) return null;
  const params = await scopeParams(tenantId);
  try {
    return parse(schema, await engineFetch(withQuery(`/proyectos/${key}${suffix}`, params), { tenantId, timeoutMs: 30_000 }));
  } catch (error) {
    if (error instanceof EngineError && error.kind === "rejected") return null;
    throw error;
  }
}

export const getProjectDetail = (tenantId: string, key: string) => projectCall(detailSchema, tenantId, key, "");
export const getProjectProgress = (tenantId: string, key: string) => projectCall(progressSchema, tenantId, key, "/avance");
export const getProjectDeviations = (tenantId: string, key: string) => projectCall(deviationsSchema, tenantId, key, "/desviaciones");

const budgetSchema = z.object({
  vigente: budgetPlan,
  derivado: budgetPlan,
  versiones: z.array(
    z.object({
      version: z.number(),
      creado: z.string(),
      ingresos: amount,
      personal: amount,
      compras: amount,
      otros: amount,
      horas: nullableAmount,
      motivo: z.string().nullable(),
      creado_por: z.string().nullable(),
    }),
  ),
});

export type ProjectBudget = z.infer<typeof budgetSchema>;

/** Presupuesto del proyecto: el vigente, el derivado de Odoo y las versiones propias. */
export const getProjectBudget = (tenantId: string, key: string) => projectCall(budgetSchema, tenantId, key, "/presupuesto");

/**
 * Guarda una versión nueva del presupuesto propio (nunca pisa la anterior). Solo lo llama una
 * acción que ya ha exigido el rol de administración del cliente.
 */
export async function saveProjectBudget(tenantId: string, userId: string, key: string, values: { ingresos: string; personal: string; compras: string; otros: string; horas: string | null; motivo: string | null }): Promise<void> {
  if (!/^[pc]-\d{1,12}$/.test(key)) throw new EngineError("rejected", "Ese proyecto no existe.");
  await engineFetch(`/proyectos/${key}/presupuesto`, { tenantId, method: "PUT", body: { ...values, user_id: userId }, timeoutMs: 30_000 });
}

/** Umbrales de alerta del cliente. */
export async function getProjectSettings(tenantId: string): Promise<ProjectThresholds> {
  await requireModuleData("finanzas");
  return parse(thresholds, await engineFetch("/proyectos/ajustes", { tenantId }));
}

/** Cambia los umbrales de alerta. Solo lo llama una acción que ya ha exigido el rol de administración. */
export async function saveProjectSettings(tenantId: string, userId: string, values: { margen_minimo_pct: string; retraso_dias: number; sobrecoste_pct: string }): Promise<void> {
  await engineFetch("/proyectos/ajustes", { tenantId, method: "PUT", body: { ...values, user_id: userId } });
}
