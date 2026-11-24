import "server-only";

import { z } from "zod";

import { crmAccess } from "@/lib/crm";
import { engineFetch, EngineError } from "@/lib/engine";

const signal = z.object({
  id: z.number(),
  regla: z.string(),
  prioridad: z.enum(["alta", "media", "baja"]),
  evidencia: z.record(z.string(), z.unknown()),
  desde: z.string(),
});
const opportunity = z.object({
  id: z.number(),
  nombre: z.string().nullable(),
  etapa: z.string().nullable(),
  comercial_id: z.number().nullable(),
  comercial: z.string().nullable(),
  importe: z.string().nullable(),
  probabilidad: z.string(),
  fecha_prevista: z.string().nullable(),
  empresa: z.string().nullable(),
  contacto: z.string().nullable(),
  tiene_correo: z.boolean(),
  tiene_telefono: z.boolean(),
  cliente_asociado: z.boolean(),
  url_odoo: z.string().nullable(),
});
const card = z.object({
  clave: z.string(),
  oportunidad_id: z.number().nullable(),
  comercial_id: z.number().nullable(),
  prioridad: z.enum(["alta", "media", "baja"]),
  estado: z.enum(["pendiente", "pospuesto"]),
  pospuesto_hasta: z.string().nullable(),
  senales: z.array(signal),
  oportunidad: opportunity.nullable(),
});
const alertsSchema = z.object({
  corte: z.string(),
  umbrales: z.record(z.string(), z.number()),
  tarjetas: z.array(card),
  pospuestas: z.array(card),
  resumen: z.object({ alta: z.number(), media: z.number(), baja: z.number() }),
  limitaciones: z.array(z.string()),
});
export type CrmAlerts = z.infer<typeof alertsSchema>;
export type AlertCard = z.infer<typeof card>;
export type AlertSignal = z.infer<typeof signal>;
export type AlertOpportunity = z.infer<typeof opportunity>;

/** Quién recibe avisos: el comercial vinculado (los suyos) o la administración (todos). */
export type AlertAudience = { kind: "comercial"; comercial: number } | { kind: "todos" } | { kind: "ninguno" };

export async function alertAudience(): Promise<AlertAudience> {
  const access = await crmAccess();
  if (access.comercial) return { kind: "comercial", comercial: access.comercial };
  return access.detail ? { kind: "todos" } : { kind: "ninguno" };
}

export async function getCrmAlerts(tenantId: string, audience: AlertAudience): Promise<CrmAlerts> {
  if (audience.kind === "ninguno") throw new EngineError("restricted", "«Acción de hoy» es para comerciales con cartera.");
  const body = { comercial: audience.kind === "comercial" ? audience.comercial : undefined };
  const parsed = alertsSchema.safeParse(await engineFetch("/crm/alerts", { method: "POST", tenantId, body }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto los avisos con formato inesperado.");
  return parsed.data;
}

export type AlertChange = { ids: number[]; estado: "realizado" | "pospuesto" | "descartado"; hasta?: string; motivo?: string };

export async function changeCrmAlerts(tenantId: string, userId: string, audience: AlertAudience, change: AlertChange): Promise<number> {
  if (audience.kind === "ninguno") throw new EngineError("restricted", "«Acción de hoy» es para comerciales con cartera.");
  const result = await engineFetch("/crm/alerts/state", {
    method: "POST",
    tenantId,
    body: { ...change, usuario: userId, comercial: audience.kind === "comercial" ? audience.comercial : undefined },
  });
  return z.object({ cambiados: z.number() }).parse(result).cambiados;
}
