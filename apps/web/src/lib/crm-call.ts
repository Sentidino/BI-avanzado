import "server-only";

import { z } from "zod";

import { type AlertAudience } from "@/lib/crm-alerts";
import { engineFetch, EngineError } from "@/lib/engine";

/** Datos del motor para «Preparar la llamada». Las cifras llegan calculadas: aquí solo se validan. */
const amount = z.string().nullable();

const option = z.object({
  id: z.number(),
  nombre: z.string().nullable(),
  cliente_asociado: z.boolean(),
  empresa: z.string().nullable(),
  comercial: z.string().nullable(),
  importe: amount,
  etapa: z.string().nullable(),
  accion_hoy: z.boolean(),
});
const optionsSchema = z.object({ corte: z.string(), oportunidades: z.array(option) });
export type CallOption = z.infer<typeof option>;

const activityItem = z.object({
  id: z.number(),
  tipo: z.string().nullable(),
  resumen: z.string().nullable(),
  fecha_limite: z.string().nullable(),
  fecha_realizada: z.string().nullable(),
  responsable: z.string().nullable(),
  dias_vencida: z.number().nullable(),
});
export type CallActivity = z.infer<typeof activityItem>;

const contextSchema = z.object({
  corte: z.string(),
  moneda: z.string(),
  ficha: z.object({
    id: z.number(),
    nombre: z.string().nullable(),
    etapa: z.string().nullable(),
    equipo: z.string().nullable(),
    comercial_id: z.number().nullable(),
    comercial: z.string().nullable(),
    importe: amount,
    probabilidades: z.object({
      oportunidad: z.string().nullable(),
      automatica_odoo: z.string().nullable(),
      historica: z.object({
        nivel: z.enum(["equipo", "empresa"]).nullable(),
        equipo: z.string().nullable(),
        tasa: z.string().nullable(),
        ganadas: z.number(),
        n: z.number(),
        desde: z.string(),
        hasta: z.string(),
      }),
    }),
    dias_abierta: z.number().nullable(),
    dias_en_etapa: z.number().nullable(),
    creada: z.string().nullable(),
    en_etapa_desde: z.string().nullable(),
    cierre_previsto: z.string().nullable(),
    origen: z.object({ origen: z.string().nullable(), medio: z.string().nullable(), campana: z.string().nullable(), referido: z.string().nullable() }),
    presupuestos: z.array(
      z.object({
        id: z.number(),
        nombre: z.string().nullable(),
        estado: z.string().nullable(),
        importe_sin_iva: amount,
        fecha_pedido: z.string().nullable(),
        creado: z.string().nullable(),
        validez: z.string().nullable(),
      }),
    ),
    canales: z.object({ correo: z.boolean(), telefono: z.boolean() }),
    url_odoo: z.string().nullable(),
  }),
  actividad: z.object({
    realizadas: z.array(activityItem),
    pendientes: z.array(activityItem),
    vencidas: z.array(activityItem),
    total_realizadas: z.number(),
  }),
  cliente: z.object({
    cliente_asociado: z.boolean(),
    empresa: z.string().nullable(),
    contacto: z.string().nullable(),
    nombre_en_titulo: z.string().nullable(),
  }),
  historico: z.object({
    perdidas_del_comercial: z.object({ n: z.number(), motivos: z.array(z.object({ motivo: z.string(), n: z.number() })) }),
  }),
  candidatos: z.array(z.object({ id: z.number(), regla: z.string(), prioridad: z.enum(["alta", "media", "baja"]), evidencia: z.record(z.string(), z.unknown()) })),
  limitaciones: z.array(z.string()),
});
export type CallContext = z.infer<typeof contextSchema>;

const RESTRICTED = "«Preparar la llamada» es para comerciales con cartera y para la administración.";

const scopeOf = (audience: AlertAudience) => (audience.kind === "comercial" ? audience.comercial : undefined);

export async function getCallOptions(tenantId: string, audience: AlertAudience): Promise<CallOption[]> {
  if (audience.kind === "ninguno") throw new EngineError("restricted", RESTRICTED);
  const result = await engineFetch("/crm/call/options", { method: "POST", tenantId, body: { comercial: scopeOf(audience) } });
  const parsed = optionsSchema.safeParse(result);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto las oportunidades con formato inesperado.");
  return parsed.data.oportunidades;
}

/** Ficha de la oportunidad, o null si no existe, está cerrada o no es del comercial. */
export async function getCallContext(tenantId: string, audience: AlertAudience, oportunidad: number): Promise<CallContext | null> {
  if (audience.kind === "ninguno") throw new EngineError("restricted", RESTRICTED);
  const result = await engineFetch("/crm/call", { method: "POST", tenantId, body: { oportunidad, comercial: scopeOf(audience) } });
  const parsed = z.object({ encontrada: z.boolean(), llamada: contextSchema.nullable() }).safeParse(result);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto la ficha con formato inesperado.");
  return parsed.data.llamada;
}
