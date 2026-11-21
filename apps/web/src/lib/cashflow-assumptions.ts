import { z } from "zod";

/**
 * Supuestos del simulador. Viajan como texto decimal: el navegador no hace cuentas con ellos,
 * solo los envía al motor, que es quien proyecta.
 */
const decimal = (min: number, max: number) =>
  z
    .string()
    .regex(/^-?\d{1,9}(\.\d{1,4})?$/)
    .refine((v) => Number(v) >= min && Number(v) <= max);

export const assumptionsSchema = z
  .object({
    crecimiento_ingresos_pct: decimal(-20, 30).optional(),
    dias_cobro: decimal(0, 365).nullable().optional(),
    dias_pago: decimal(0, 365).nullable().optional(),
    variacion_gastos_pct: decimal(-80, 200).optional(),
    gasto_mensual_nuevo: decimal(-10_000_000, 10_000_000).optional(),
    inversion_puntual: decimal(0, 100_000_000).optional(),
    mes_inversion: z.number().int().min(1).max(12).optional(),
    financiacion_puntual: decimal(0, 100_000_000).optional(),
    mes_financiacion: z.number().int().min(1).max(12).optional(),
  })
  .strict();

export type Assumptions = z.infer<typeof assumptionsSchema>;
