import "server-only";

import { z } from "zod";

import { query } from "@/lib/db";
import { engineFetch, EngineError } from "@/lib/engine";

export type PrivacyContacts = { cliente: string; clienteCorreo: string | null; sentidinoCorreo: string | null };

/** Nombre del cliente y sus contactos de privacidad. Un despliegue es un cliente: el primero. */
export async function privacyContacts(tenantId?: string): Promise<PrivacyContacts | null> {
  const rows = await query<{ name: string; privacy_email: string | null; processor_email: string | null }>(
    tenantId
      ? "SELECT name, privacy_email, processor_email FROM tenants WHERE id = $1"
      : "SELECT name, privacy_email, processor_email FROM tenants ORDER BY created_at LIMIT 1",
    tenantId ? [tenantId] : [],
  );
  const row = rows[0];
  return row ? { cliente: row.name, clienteCorreo: row.privacy_email, sentidinoCorreo: row.processor_email } : null;
}

export async function saveClientContact(tenantId: string, email: string | null): Promise<void> {
  await query("UPDATE tenants SET privacy_email = $2 WHERE id = $1", [tenantId, email]);
}

export async function saveProcessorContact(tenantId: string, email: string | null): Promise<void> {
  await query("UPDATE tenants SET processor_email = $2 WHERE id = $1", [tenantId, email]);
}

const modelsSchema = z.array(
  z.object({ modelo: z.string(), nombre: z.string(), modulo: z.string(), campos: z.array(z.object({ campo: z.string(), tipo: z.string() })) }),
);
export type CopiedModel = z.infer<typeof modelsSchema>[number];

/** Qué se copia de Odoo, de la misma lista que usa la sincronización. */
export async function copiedModels(): Promise<CopiedModel[]> {
  const parsed = modelsSchema.safeParse(await engineFetch("/odoo/models"));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto una lista de datos con formato inesperado.");
  return parsed.data;
}

/** Todo lo propio de la app para este cliente, sin contraseñas ni claves. */
export async function exportTenantData(tenantId: string): Promise<unknown> {
  return engineFetch("/tenant/export", { tenantId, timeoutMs: 60_000 });
}

/** Borra el cliente entero. El nombre exacto es la confirmación. */
export async function deleteTenantData(tenantId: string, confirmation: string): Promise<{ total: number }> {
  const result = (await engineFetch("/tenant/delete", {
    method: "POST",
    tenantId,
    body: { confirmacion: confirmation },
    timeoutMs: 280_000,
  })) as { total?: number };
  return { total: Number(result.total ?? 0) };
}

/**
 * Borra la copia de Odoo (y lo calculado con ella) para volver a sincronizar desde cero.
 * Conserva usuarios, informes y ajustes. La confirmación es escribir BORRAR.
 */
export async function resetOdooCopy(tenantId: string, confirmation: string): Promise<{ total: number }> {
  const result = (await engineFetch("/tenant/odoo-copy/reset", {
    method: "POST",
    tenantId,
    body: { confirmacion: confirmation },
    timeoutMs: 280_000,
  })) as { total?: number };
  return { total: Number(result.total ?? 0) };
}
