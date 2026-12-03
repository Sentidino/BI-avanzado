import "server-only";

import { z } from "zod";

import { selectedCompany } from "@/lib/company";
import { crmAccess } from "@/lib/crm";
import { EngineError, engineFetch } from "@/lib/engine";
import type { PeriodRange } from "@/lib/periods";

/** Importes como texto con dos decimales: solo pasan a número al dibujar. */
const amount = z.string().regex(/^-?\d+\.\d{2}$/);

const subscriptionRow = z.object({
  pedido_id: z.number(),
  pedido: z.string().nullable(),
  pedido_url: z.string().nullable(),
  cliente_id: z.number().nullable(),
  cliente: z.string(),
  plan: z.string().nullable(),
  fecha: z.string(),
  /** Ingreso mensual recurrente del contrato, o null si Odoo no lo tiene. */
  mensual: amount.nullable(),
  comercial: z.string(),
  motivo: z.string().nullable(),
});

const totals = z.object({ numero: z.number(), mensual: amount, sin_importe: z.number() });

const schema = z.object({
  periodo: z.object({ desde: z.string(), hasta: z.string() }),
  suscripciones_disponibles: z.boolean(),
  renovaciones_separadas: z.boolean(),
  detalle: z.enum(["semana", "mes"]),
  altas: z.object({ totales: totals, filas: z.array(subscriptionRow) }),
  bajas: z.object({ totales: totals, filas: z.array(subscriptionRow) }),
  neto: z.object({ numero: z.number(), mensual: amount }),
  serie: z.array(
    z.object({ desde: z.string(), hasta: z.string(), etiqueta: z.string(), altas: z.number(), bajas: z.number(), altas_mensual: amount, bajas_mensual: amount }),
  ),
  instalaciones: z.object({
    totales: z.object({ clientes: z.number(), pedidos: z.number(), importe: amount }),
    clientes: z.array(
      z.object({
        cliente_id: z.number().nullable(),
        cliente: z.string(),
        productos: z.array(z.string()),
        pedidos: z.number(),
        importe: amount,
        ultimo_pedido: z.string(),
        ultimo_pedido_nombre: z.string().nullable(),
        ultimo_pedido_url: z.string().nullable(),
      }),
    ),
    productos: z.array(z.object({ producto: z.string(), pedidos: z.number(), clientes: z.number(), importe: amount })),
  }),
  notas: z.array(z.string()),
});

export type SubscriptionsReport = z.infer<typeof schema> & {
  /** Si se enseña el comercial de cada contrato: a su dueño y a la administración, no al resto. */
  verComercial: boolean;
};

/**
 * Altas y bajas de suscripciones y clientes con instalación en un periodo. El ámbito del comercial
 * y la empresa seleccionada se aplican aquí, no en la página, para que nada se los salte.
 */
export async function getSubscriptions(tenantId: string, period: PeriodRange): Promise<SubscriptionsReport> {
  const access = await crmAccess();
  const empresa = await selectedCompany(tenantId);
  const raw = await engineFetch("/crm/suscripciones", {
    method: "POST",
    tenantId,
    body: { ...period, comercial: access.comercial ?? undefined, empresa: empresa ?? undefined },
    timeoutMs: 30_000,
  });
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto suscripciones con formato inesperado.");
  return { ...parsed.data, verComercial: access.detail || access.comercial !== null };
}
