import "server-only";

import { z } from "zod";

import { selectedCompany } from "@/lib/company";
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
  /** Contratos de suscripción vivos hoy, su ingreso mensual recurrente y lo facturado por suscripción en 12 meses. */
  suscripciones: z.object({ activas: z.number(), mrr: amount, facturacion_12m: amount }),
});

const searchSchema = z.object({
  consulta: z.string(),
  suscripciones_disponibles: z.boolean(),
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
  // Con varias empresas, cada una tiene sus clientes y sus cifras: manda la seleccionada.
  const selected = await selectedCompany(tenantId);
  if (selected !== null) params.set("empresa", String(selected));
  return parse(searchSchema, await engineFetch(`/clientes/buscar?${params}`, { tenantId }));
}

/** Cabecera de un cliente, o null si no existe, no ha facturado o no está en el ámbito del usuario. */
export async function getClientSummary(tenantId: string, id: number): Promise<ClientSummary | null> {
  await requireModuleData("finanzas");
  const scope = await currentScope();
  const params = new URLSearchParams();
  if (scope.comercial) params.set("comercial", String(scope.comercial));
  const selected = await selectedCompany(tenantId);
  if (selected !== null) params.set("empresa", String(selected));
  try {
    return parse(clientSchema, await engineFetch(`/clientes/${id}/resumen${params.size ? `?${params}` : ""}`, { tenantId }));
  } catch (error) {
    if (error instanceof EngineError && error.kind === "rejected") return null; // 404: no existe o no es suyo
    throw error;
  }
}

const pct = z.string().nullable();

const detailSchema = z.object({
  periodo: z.object({ desde: z.string(), hasta: z.string() }),
  ranking: z.object({ facturacion: amount, total_clientes: amount, peso_pct: pct, posicion: z.number().nullable(), de: z.number() }),
  abonos: z.object({ facturas: z.number(), importe: amount, facturado_bruto: amount, pct_sobre_facturado: pct }),
  productos: z.object({
    filas: z.array(
      z.object({
        producto_id: z.number().nullable(),
        producto: z.string(),
        ventas: amount,
        cantidad: z.string(),
        peso_pct: pct,
        coste: amount.nullable(),
        margen: amount.nullable(),
        margen_pct: pct,
        con_coste: z.boolean(),
      }),
    ),
    otros: z.object({ productos: z.number(), ventas: amount, peso_pct: pct }).nullable(),
    total_ventas: amount,
  }),
  margen: z.object({
    evaluable: z.boolean(),
    ventas: amount,
    ventas_con_coste: amount,
    cobertura_pct: pct,
    coste: amount.nullable(),
    margen: amount.nullable(),
    margen_pct: pct,
    motivo: z.string().nullable(),
  }),
  notas: z.array(z.string()),
});

export type ClientDetail = z.infer<typeof detailSchema>;

/** Productos, abonos, peso y posición, y margen de un cliente en un periodo. Mismo ámbito que la búsqueda. */
export async function getClientDetail(tenantId: string, id: number, range: { desde: string; hasta: string }, company: number | null): Promise<ClientDetail> {
  await requireModuleData("finanzas");
  const scope = await currentScope();
  const params = new URLSearchParams({ desde: range.desde, hasta: range.hasta });
  const selected = (await selectedCompany(tenantId)) ?? company;
  if (selected) params.set("empresa", String(selected));
  if (scope.comercial) params.set("comercial", String(scope.comercial));
  return parse(detailSchema, await engineFetch(`/clientes/${id}/detalle?${params}`, { tenantId, timeoutMs: 30_000 }));
}

const rankingRow = z.object({
  id: z.number(),
  nombre: z.string(),
  nif: z.string().nullable(),
  facturacion: amount,
  suscripciones: z.object({ facturacion: amount, peso_pct: pct, margen: amount.nullable(), activas: z.number(), mrr: amount }),
  resto: z.object({ facturacion: amount, margen: amount.nullable() }),
  /** Compras y gastos vinculados a sus ventas, o null si ninguna venta tiene coste vinculado. */
  coste: amount.nullable(),
  /** De ese coste: el coste de ventas ligado a sus productos y los costes de sus proyectos (cuentas analíticas). */
  coste_producto: amount.nullable(),
  coste_proyectos: amount.nullable(),
  proyectos: z.array(z.object({ id: z.number(), nombre: z.string(), coste: amount })),
  margen: amount.nullable(),
  margen_pct: pct,
  cobertura_pct: pct,
  evaluable: z.boolean(),
  posicion_facturacion: z.number(),
  posicion_rentabilidad: z.number().nullable(),
});

const rankingSchema = z.object({
  periodo: z.object({ desde: z.string(), hasta: z.string() }),
  suscripciones_disponibles: z.boolean(),
  totales: z.object({
    clientes: z.number(),
    clientes_con_suscripcion: z.number(),
    clientes_evaluables: z.number(),
    facturacion: amount,
    suscripciones: amount,
    resto: amount,
    suscripciones_pct: pct,
    coste: amount.nullable(),
    coste_producto: amount.nullable(),
    coste_proyectos: amount.nullable(),
    clientes_con_proyectos: z.number(),
    margen: amount.nullable(),
    margen_suscripciones: amount.nullable(),
    margen_resto: amount.nullable(),
    margen_pct: pct,
    cobertura_pct: pct,
    mrr: amount,
    suscripciones_activas: z.number(),
  }),
  mostrados: z.number(),
  clientes: z.array(rankingRow),
  notas: z.array(z.string()),
});

export type ClientRanking = z.infer<typeof rankingSchema>;
export type ClientRankingRow = z.infer<typeof rankingRow>;

/** Clientes de más a menos por facturación y por rentabilidad, con las suscripciones aparte. Mismo ámbito que la búsqueda. */
export async function getClientRanking(tenantId: string, range: { desde: string; hasta: string }, company: number | null): Promise<ClientRanking> {
  await requireModuleData("finanzas");
  const scope = await currentScope();
  const params = new URLSearchParams({ desde: range.desde, hasta: range.hasta });
  const selected = (await selectedCompany(tenantId)) ?? company;
  if (selected) params.set("empresa", String(selected));
  if (scope.comercial) params.set("comercial", String(scope.comercial));
  return parse(rankingSchema, await engineFetch(`/clientes/ranking?${params}`, { tenantId, timeoutMs: 30_000 }));
}
