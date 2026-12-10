import "server-only";

import { z } from "zod";

import { selectedCompany } from "@/lib/company";
import { EngineError, engineFetch } from "@/lib/engine";
import { currentScope, requireModuleData, restricted } from "@/lib/scope";

/**
 * Previsiones ya calculadas por el motor. Los importes llegan como texto y solo se convierten a
 * número al dibujar. Una previsión es una estimación: siempre viaja con su error histórico.
 */
const amount = z.string();

const pointSchema = z.object({
  mes: z.string(),
  valor: amount,
  inf80: amount,
  sup80: amount,
  inf95: amount,
  sup95: amount,
});

const seriesSchema = z.object({
  id: z.string(),
  nombre: z.string(),
  descripcion: z.string(),
  unidad: z.literal("moneda"),
  historia: z.array(z.object({ mes: z.string(), valor: amount })),
  mes_en_curso: z.object({ mes: z.string(), hasta: z.string(), valor: amount }),
  disponible: z.boolean(),
  motivo: z.string().nullable(),
  meses_historia: z.number(),
  modelo: z.string().nullable(),
  modelo_nombre: z.string().nullable(),
  wape: z.string().nullable(),
  wape_referencia: z.string().nullable(),
  meses_validacion: z.number(),
  estacional: z.boolean(),
  mejora_referencia: z.boolean(),
  avisos: z.array(z.string()),
  modelos: z.array(z.object({ modelo: z.string(), nombre: z.string(), wape: z.string().nullable() })),
  puntos: z.array(pointSchema),
  cierre_ejercicio: z
    .object({
      desde: z.string(),
      hasta: z.string(),
      meses_reales: z.number(),
      meses_previstos: z.number(),
      real: amount,
      previsto: amount,
      total: amount,
      inf80: amount,
      sup80: amount,
      inf95: amount,
      sup95: amount,
    })
    .nullable(),
  familia_id: z.number().optional(),
});

const weekSchema = z.object({
  semana: z.number(),
  cobros: amount,
  cobros_recurrentes: amount,
  pagos: amount,
  nominas: amount,
  pagos_recurrentes: amount,
  impuestos: amount,
  entradas: amount,
  salidas: amount,
  neto: amount,
  saldo: amount,
});

const scenarioId = z.enum(["prudente", "esperado", "optimista"]);

const treasurySchema = z.object({
  fecha: z.string(),
  saldo_inicial: amount,
  semanas: z.array(z.object({ semana: z.number(), desde: z.string(), hasta: z.string() })),
  escenarios: z.array(
    z.object({
      id: scenarioId,
      nombre: z.string(),
      descripcion: z.string(),
      semanas: z.array(weekSchema),
      saldo_final: amount,
      saldo_minimo: amount,
      semana_minima: z.number().nullable(),
      semana_descubierto: z.number().nullable(),
    }),
  ),
  partidas: z.array(
    z.object({
      fecha: z.string(),
      semana: z.number(),
      tipo: z.string(),
      concepto: z.string(),
      contacto: z.string().nullable(),
      vencimiento: z.string(),
      importe: amount,
      factura_id: z.number().nullable(),
      estimado: z.boolean(),
    }),
  ),
  recurrentes: z.array(
    z.object({ tipo: z.string(), concepto: z.string(), importe_mensual: amount.nullable(), detalle: z.string() }),
  ),
  supuestos: z.object({
    retraso_cobro_dias: z.string(),
    retraso_pago_dias: z.string(),
    clientes_con_historial: z.number(),
    proveedores_con_historial: z.number(),
    facturas_cobradas: z.number(),
    facturas_pagadas: z.number(),
  }),
  error_historico: z
    .object({ facturas: z.number(), desviacion_media_dias: z.string(), en_su_semana_pct: z.string() })
    .nullable(),
  fuera_de_horizonte: z.partialRecord(scenarioId, z.record(z.string(), amount)),
  avisos: z.array(z.string()),
});

const forecastsSchema = z.object({
  calculado: z.string().nullable(),
  series: z.array(seriesSchema),
  tesoreria: treasurySchema.nullable(),
  /** Empresa de la tesorería; null u omitido si es la suma de todas. */
  tesoreria_empresa: z.number().nullable().optional(),
});

export type ForecastSeries = z.infer<typeof seriesSchema>;
export type ForecastPoint = z.infer<typeof pointSchema>;
export type TreasuryForecast = z.infer<typeof treasurySchema>;
export type TreasuryScenario = TreasuryForecast["escenarios"][number];
export type Forecasts = z.infer<typeof forecastsSchema>;

function parse(data: unknown): Forecasts {
  const parsed = forecastsSchema.safeParse(data);
  if (!parsed.success) {
    throw new EngineError("invalid", "El motor ha devuelto unas previsiones con formato inesperado.");
  }
  return parsed.data;
}

/** Lee lo ya calculado. No lanza ningún modelo: la pantalla no espera. */
export async function getForecasts(tenantId: string): Promise<Forecasts> {
  await requireModuleData("finanzas");
  // Las previsiones son de toda la empresa: no se pueden limitar a la cartera de un comercial.
  if ((await currentScope()).comercial) throw restricted();
  // Con varias empresas, la tesorería es la de la empresa seleccionada: nunca la suma de todas
  // salvo que se pida «todas» a propósito. Las series de cierre siguen sumando todas.
  const company = await selectedCompany(tenantId);
  return parse(await engineFetch(company === null ? "/forecasts" : `/forecasts?empresa=${company}`, { tenantId, timeoutMs: 30_000 }));
}

/** Rehace las previsiones sin esperar a la siguiente sincronización. */
export async function recomputeForecasts(tenantId: string): Promise<Forecasts> {
  return parse(await engineFetch("/forecasts/recompute", { method: "POST", tenantId, timeoutMs: 60_000 }));
}
