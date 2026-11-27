import "server-only";

import { z } from "zod";

import { EngineError, engineFetch } from "@/lib/engine";
import { currentScope, requireModuleData } from "@/lib/scope";

const amount = z.string().regex(/^-?\d+(\.\d{2})?$/);

const clientSchema = z.object({
  id: z.number(),
  nombre: z.string(),
  nif: z.string().nullable(),
  facturas: z.number(),
  ultima_factura: z.string().nullable(),
  facturacion_12m: amount,
  pendiente: amount,
});

const searchSchema = z.object({
  consulta: z.string(),
  limite: z.number(),
  total: z.number(),
  clientes: z.array(clientSchema),
  nota: z.string(),
});

export type ClientSummary = z.infer<typeof clientSchema>;
export type ClientSearch = z.infer<typeof searchSchema>;

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto datos de clientes con formato inesperado.");
  return parsed.data;
}

/**
 * Busca clientes por nombre o NIF. Quien solo ve su cartera comercial solo encuentra los clientes
 * de sus facturas: el ámbito se aplica aquí, no en la página, para que nada se lo salte.
 */
export async function searchClients(tenantId: string, query: string, limit = 10): Promise<ClientSearch> {
  await requireModuleData("finanzas");
  const scope = await currentScope();
  const params = new URLSearchParams({ q: query.slice(0, 80), limite: String(limit) });
  if (scope.comercial) params.set("comercial", String(scope.comercial));
  return parse(searchSchema, await engineFetch(`/clientes/buscar?${params}`, { tenantId }));
}

/** Cabecera de un cliente, o null si no existe, no ha facturado o no está en el ámbito del usuario. */
export async function getClientSummary(tenantId: string, id: number): Promise<ClientSummary | null> {
  await requireModuleData("finanzas");
  const scope = await currentScope();
  const params = new URLSearchParams();
  if (scope.comercial) params.set("comercial", String(scope.comercial));
  try {
    return parse(clientSchema, await engineFetch(`/clientes/${id}/resumen${params.size ? `?${params}` : ""}`, { tenantId }));
  } catch (error) {
    if (error instanceof EngineError && error.kind === "rejected") return null; // 404: no existe o no es suyo
    throw error;
  }
}
