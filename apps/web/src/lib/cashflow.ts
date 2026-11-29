import "server-only";

import { z } from "zod";

import { assumptionsSchema, type Assumptions } from "@/lib/cashflow-assumptions";
import { selectedCompany } from "@/lib/company";
import { EngineError, engineFetch } from "@/lib/engine";
import { currentScope, requireModuleData, restricted } from "@/lib/scope";

/** Importe o ratio exacto: texto decimal. Solo se convierte a número al dibujar. */
const amount = z.string();
const maybeAmount = z.string().nullable();
const period = z.object({ desde: z.string(), hasta: z.string() });
const unit = z.enum(["moneda", "porcentaje", "dias", "unidades", "veces", "mes", "meses"]);

const kpiSchema = z.object({
  id: z.string(),
  nombre: z.string(),
  descripcion: z.string(),
  unidad: unit,
  sentido: z.enum(["sube_bueno", "sube_malo", "neutro"]),
  valor: maybeAmount,
  anterior: maybeAmount,
  variacion: maybeAmount,
  variacion_pct: maybeAmount,
});

const bucketSchema = z.object({ id: z.union([z.string(), z.number()]).nullable(), nombre: z.string(), valor: amount });

const scenarioSchema = z.object({
  id: z.enum(["prudente", "esperado", "optimista"]),
  nombre: z.string(),
  descripcion: z.string(),
  caja_final: amount,
  caja_minima: amount,
  mes_caja_minima: z.string(),
  mes_ruptura: z.string().nullable(),
  meses: z.array(
    z.object({ mes: z.string(), ingresos: amount, ebitda: amount, flujo_caja_libre: amount, caja: amount }),
  ),
});

const decisionSchema = z.object({
  id: z.string(),
  severidad: z.enum(["critica", "aviso", "oportunidad", "positiva"]),
  titulo: z.string(),
  detalle: z.string(),
  accion: z.string(),
  cifras: z.array(z.object({ etiqueta: z.string(), valor: maybeAmount, unidad: unit })),
});

const cashSchema = z.object({
  actual: amount,
  flujo_caja_libre_mensual: amount,
  autonomia_meses: maybeAmount,
  punto_equilibrio_mensual: maybeAmount,
  ingresos_mensuales: amount,
});

const projectionSchema = z.object({
  horizonte_meses: z.number(),
  base: z.object({
    caja: amount,
    ingresos_mensuales: amount,
    margen_bruto_pct: maybeAmount,
    gastos_mensuales: amount,
    inversiones_mensuales: amount,
    dias_cobro: maybeAmount,
    dias_pago: maybeAmount,
  }),
  supuestos: z.record(z.string(), z.union([z.string(), z.number()]).nullable()),
  escenarios: z.array(scenarioSchema),
});

const metaSchema = z.object({
  periodo: period,
  periodo_anterior: period,
  ultima_sincronizacion: z.string().nullable(),
  fiable: z.boolean(),
  con_datos: z.boolean(),
  datos: period.nullable(),
  empresas: z.array(z.object({ id: z.number(), nombre: z.string(), moneda: z.string().nullable() })),
  periodo_referencia: period.optional(),
  meses_de_historia: z.number().optional(),
});

const reportSchema = z.object({
  metadatos: metaSchema,
  indicadores: z.array(kpiSchema),
  caja: cashSchema,
  puente: z.object({
    pasos: z.array(
      z.object({
        id: z.string(),
        nombre: z.string(),
        tipo: z.enum(["inicio", "paso", "subtotal", "total"]),
        valor: amount,
      }),
    ),
    cuadra: z.boolean(),
    caja_inicial: amount,
    caja_final: amount,
  }),
  evolucion: z.array(
    z.object({
      mes: z.string(),
      ebitda: maybeAmount,
      flujo_caja_operativo: maybeAmount,
      inversiones: maybeAmount,
      flujo_caja_libre: maybeAmount,
      tesoreria: maybeAmount,
      clientes: maybeAmount,
      proveedores: maybeAmount,
      ingresos: maybeAmount,
    }),
  ),
  circulante: z.object({
    periodo_medio_cobro: maybeAmount,
    periodo_medio_pago: maybeAmount,
    pendiente_cobro: maybeAmount,
    pendiente_pago: maybeAmount,
    antiguedad_cobro: z.array(bucketSchema),
    antiguedad_pago: z.array(bucketSchema),
    mayores_deudores: z.array(bucketSchema),
  }),
  proyeccion: projectionSchema,
  decisiones: z.array(decisionSchema),
});

const emptySchema = z.object({ metadatos: metaSchema });

export type CashflowReport = z.infer<typeof reportSchema>;
export type CashflowMeta = z.infer<typeof metaSchema>;
export type CashflowKpi = z.infer<typeof kpiSchema>;
export type CashflowDecision = z.infer<typeof decisionSchema>;
export type CashflowScenario = z.infer<typeof scenarioSchema>;
export type CashflowSimulation = Pick<CashflowReport, "caja" | "proyeccion" | "decisiones">;

export type CashflowRequest = {
  periodo: { desde: string; hasta: string };
  empresas?: number[];
  supuestos?: Assumptions;
};

/** Informe de flujo de caja libre. Devuelve null en `informe` si todavía no hay contabilidad. */
export async function getCashflowReport(
  tenantId: string,
  request: CashflowRequest,
): Promise<{ meta: CashflowMeta; informe: CashflowReport | null }> {
  await requireModuleData("finanzas");
  // El flujo de caja es de toda la empresa: no se puede limitar a la cartera de un comercial.
  if ((await currentScope()).comercial) throw restricted();
  const company = await selectedCompany(tenantId);
  const body = {
    periodo: request.periodo,
    // Con varias empresas se enseña una cada vez: la seleccionada manda sobre la pedida.
    empresas: company === null ? (request.empresas ?? []) : [company],
    supuestos: assumptionsSchema.parse(request.supuestos ?? {}),
  };
  const raw = await engineFetch("/reports/cash-flow", {
    method: "POST",
    body,
    tenantId,
    timeoutMs: 25_000,
  });
  const full = reportSchema.safeParse(raw);
  if (full.success) return { meta: full.data.metadatos, informe: full.data };
  const empty = emptySchema.safeParse(raw);
  if (empty.success && !empty.data.metadatos.con_datos) {
    return { meta: empty.data.metadatos, informe: null };
  }
  throw new EngineError("invalid", "El motor ha devuelto un informe con formato inesperado.");
}
