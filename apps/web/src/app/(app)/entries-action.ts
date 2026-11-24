"use server";

import { z } from "zod";

import { AGING_BUCKETS, getEntries, getInvoices, type Entries, type Invoices } from "@/lib/dashboard";
import { auditView } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { consume, LIMITS, TOO_MANY } from "@/lib/rate-limit";
import { getCurrentUser } from "@/lib/session";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const inputSchema = z.object({
  periodo: z.object({ desde: date, hasta: date }),
  filtros: z.partialRecord(
    z.enum(["empresa", "cuenta", "contacto", "diario", "linea"]),
    z.array(z.union([z.number().int(), z.string().regex(/^[a-z_]{1,40}$/)])).min(1).max(50),
  ),
  busqueda: z.string().max(100).optional(),
  orden: z.enum(["fecha", "importe", "cuenta", "contacto"]).optional(),
  sentido: z.enum(["asc", "desc"]).optional(),
  limite: z.number().int().min(1).max(1000).optional(),
  desplazamiento: z.number().int().min(0).max(1_000_000).optional(),
});

type DetailQuery = {
  periodo: { desde: string; hasta: string };
  filtros: Record<string, unknown>;
  busqueda?: string;
  limite?: number;
  desplazamiento?: number;
};

/** Anota qué detalle se ha abierto. Las páginas siguientes de la misma tabla no se repiten. */
async function noteDetail(user: { id: string; tenantId: string }, table: string, input: DetailQuery): Promise<void> {
  if (input.desplazamiento) return;
  // La exportación pide de una vez el máximo de filas.
  const exported = input.limite === 1000;
  await auditView({
    tenantId: user.tenantId,
    userId: user.id,
    action: exported ? "detalle.exportado" : "detalle.consultado",
    entity: "detail",
    entityId: table,
    detail: { desde: input.periodo.desde, hasta: input.periodo.hasta, filtros: input.filtros, ...(input.busqueda ? { busqueda: input.busqueda } : {}) },
    ip: await clientIp(),
  });
}

export type EntriesResult = { ok: true; data: Entries } | { ok: false; error: string };

/** Apuntes para la tabla de detalle. El tenant sale de la sesión, nunca de la petición. */
export async function loadEntries(input: unknown): Promise<EntriesResult> {
  const user = await getCurrentUser();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "La consulta del detalle no es válida." };
  if (!(await consume(LIMITS.detail, user.id)).ok) return { ok: false, error: TOO_MANY };
  try {
    const data = await getEntries(user.tenantId, parsed.data);
    await noteDetail(user, "apuntes", parsed.data);
    return { ok: true, data };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, error: error.message };
    throw error;
  }
}

const invoicesInput = z.object({
  tipo: z.enum(["venta", "compra"]),
  periodo: z.object({ desde: date, hasta: date }),
  pendientes: z.boolean().optional(),
  filtros: z.partialRecord(z.enum(["empresa", "contacto", "comercial"]), z.array(z.number().int()).min(1).max(50)),
  tramos: z.array(z.enum(AGING_BUCKETS)).max(5).optional(),
  busqueda: z.string().max(100).optional(),
  orden: z.enum(["fecha", "vencimiento", "importe", "pendiente", "contacto"]).optional(),
  sentido: z.enum(["asc", "desc"]).optional(),
  limite: z.number().int().min(1).max(1000).optional(),
  desplazamiento: z.number().int().min(0).max(1_000_000).optional(),
});

export type InvoicesResult = { ok: true; data: Invoices } | { ok: false; error: string };

/** Facturas para la tabla de detalle. */
export async function loadInvoices(input: unknown): Promise<InvoicesResult> {
  const user = await getCurrentUser();
  const parsed = invoicesInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "La consulta de facturas no es válida." };
  if (!(await consume(LIMITS.detail, user.id)).ok) return { ok: false, error: TOO_MANY };
  try {
    const data = await getInvoices(user.tenantId, parsed.data);
    await noteDetail(user, `facturas-${parsed.data.tipo}`, parsed.data);
    return { ok: true, data };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, error: error.message };
    throw error;
  }
}
