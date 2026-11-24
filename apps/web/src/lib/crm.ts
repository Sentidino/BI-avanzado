import "server-only";

import { z } from "zod";

import { engineFetch, EngineError } from "@/lib/engine";
import { hasRole } from "@/lib/roles";
import { currentScope, requireModuleData } from "@/lib/scope";
import { getCurrentUser } from "@/lib/session";

/**
 * Qué parte del CRM ve el usuario. Siempre pasa por aquí: módulo, cartera y desglose.
 * - Sin el módulo CRM: nada.
 * - Con cartera de un comercial: solo lo suyo.
 * - Administradores: el desglose por comercial (tablero de dirección).
 * - Resto: los totales de la empresa, sin comparar personas.
 */
export async function crmAccess(): Promise<{ comercial: number | null; detail: boolean }> {
  await requireModuleData("crm");
  const [scope, user] = await Promise.all([currentScope(), getCurrentUser()]);
  if (scope.comercial) return { comercial: scope.comercial, detail: false };
  return { comercial: null, detail: hasRole(user.role, "cliente_admin") };
}

const amount = z.string().nullable();
const summary = z.object({
  objetivo: amount,
  contratado: amount,
  cumplimiento: amount,
  ponderado: amount,
  prevision: amount,
  cobertura: amount,
  deficit: amount,
  excedente: amount,
});
const forecastSchema = z.object({
  corte: z.string(),
  metodo_probabilidad: z.string(),
  ventanas: z.array(
    z.object({
      id: z.string(),
      nombre: z.string(),
      desde: z.string(),
      hasta: z.string(),
      objetivo_comparable: z.boolean(),
      total: summary,
      comerciales: z.array(summary.extend({ comercial_id: z.number(), comercial: z.string() })),
      contratado_sin_oportunidad: amount,
      oportunidades: z.number(),
      concentracion: z.object({
        operaciones: z.array(z.object({ id: z.number(), nombre: z.string().nullable(), comercial: z.string().nullable(), fecha_prevista: z.string(), ponderado: z.string() })),
        peso: z.string().nullable(),
      }),
    }),
  ),
  fuera_de_prevision: z.record(z.string(), z.object({ oportunidades: z.number(), importe: z.string() })),
});
export type CrmForecast = z.infer<typeof forecastSchema>;

const funnelSchema = z.object({
  periodo: z.object({ desde: z.string(), hasta: z.string() }),
  etapas: z.array(z.object({ id: z.string(), nombre: z.string(), real: z.number(), nota: z.string() })),
  reuniones: z.number().nullable(),
  reuniones_motivo: z.string(),
  por_origen: z.array(z.object({ origen: z.string(), leads: z.number(), cualificadas: z.number(), ganadas: z.number(), conversion: amount })),
});
export type CrmFunnel = z.infer<typeof funnelSchema>;

const cycle = z.object({ n: z.number(), media: z.number().nullable(), mediana: z.number().nullable() });
const conversionSchema = z.object({
  exito: z.object({ ganadas: z.number(), perdidas: z.number(), tasa: amount }),
  ciclo_dias: z.object({ ganadas: cycle, perdidas: cycle }),
  motivos_perdida: z.array(z.object({ motivo: z.string(), n: z.number(), porcentaje: amount, caso_aislado: z.boolean() })),
  estancadas: z.object({
    umbral_dias: z.number(),
    criterio: z.string(),
    operaciones: z.array(
      z.object({
        id: z.number(),
        nombre: z.string().nullable(),
        etapa: z.string().nullable(),
        comercial: z.string().nullable(),
        importe: amount,
        dias_sin_avance: z.number(),
        proxima_actividad: z.string().nullable(),
        actividades_vencidas: z.number(),
        ultima_actividad_realizada: z.string().nullable(),
        tiene_correo: z.boolean(),
        tiene_telefono: z.boolean(),
        url_odoo: z.string().nullable(),
      }),
    ),
  }),
});
export type CrmConversion = z.infer<typeof conversionSchema>;

const contractingSchema = z.object({
  comerciales: z.array(
    z.object({
      comercial_id: z.number().nullable(),
      comercial: z.string(),
      contratado: amount,
      pedidos: z.number(),
      ticket_medio: amount,
      margen: amount,
      margen_pct: amount,
      lineas_sin_coste: z.number(),
      sin_oportunidad: amount,
      pedidos_sin_oportunidad: z.number(),
    }),
  ),
  total: z.object({ contratado: amount, pedidos: z.number(), ticket_medio: amount, sin_oportunidad: amount }),
  preventa_motivo: z.string(),
});
export type CrmContracting = z.infer<typeof contractingSchema>;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto datos del CRM con formato inesperado.");
  return parsed.data;
}

export async function getCrmForecast(tenantId: string): Promise<CrmForecast> {
  const access = await crmAccess();
  const result = parse(forecastSchema, await engineFetch("/crm/forecast", { method: "POST", tenantId, body: { comercial: access.comercial ?? undefined } }));
  // Sin permiso de dirección, nada de comparar personas.
  return access.detail ? result : { ...result, ventanas: result.ventanas.map((w) => ({ ...w, comerciales: [] })) };
}

type Period = { desde: string; hasta: string };

export async function getCrmFunnel(tenantId: string, periodo: Period): Promise<CrmFunnel> {
  const access = await crmAccess();
  return parse(funnelSchema, await engineFetch("/crm/funnel", { method: "POST", tenantId, body: { ...periodo, comercial: access.comercial ?? undefined } }));
}

export async function getCrmConversion(tenantId: string, periodo: Period): Promise<CrmConversion> {
  const access = await crmAccess();
  return parse(conversionSchema, await engineFetch("/crm/conversion", { method: "POST", tenantId, body: { ...periodo, comercial: access.comercial ?? undefined } }));
}

export async function getCrmContracting(tenantId: string, periodo: Period): Promise<CrmContracting> {
  const access = await crmAccess();
  const result = parse(contractingSchema, await engineFetch("/crm/contracting", { method: "POST", tenantId, body: { ...periodo, comercial: access.comercial ?? undefined } }));
  return access.detail || access.comercial ? result : { ...result, comerciales: [] };
}

/** «0.9167» (tanto por uno) a texto con una cifra decimal: «91,7 %». */
export function ratioPercent(value: string | null): number | null {
  return value === null ? null : Number(value) * 100;
}
