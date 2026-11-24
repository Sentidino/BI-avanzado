import "server-only";

import { query } from "@/lib/db";

/**
 * Registra un error del servidor de la interfaz: tipo y lugar, nunca el mensaje, que puede
 * llevar nombres, importes o lo que el usuario escribió. El identificador `digest` permite
 * buscar el error completo en los registros de Vercel.
 */
export async function recordError(entry: { kind: string; place: string; digest?: string | null; tenantId?: string | null }): Promise<void> {
  try {
    await query(
      `INSERT INTO error_log (tenant_id, source, kind, place, digest)
       SELECT $1::uuid, 'web', $2, $3, $4
        WHERE $1::uuid IS NULL OR EXISTS (SELECT 1 FROM tenants WHERE id = $1::uuid)`,
      [entry.tenantId ?? null, entry.kind.slice(0, 120), entry.place.slice(0, 200), entry.digest?.slice(0, 64) ?? null],
    );
  } catch {
    // Registrar un error no puede provocar otro.
  }
}

/** Ruta sin parámetros: el lugar del error sin filtros ni búsquedas del usuario. */
export function placeOf(method: string, path: string): string {
  return `${method} ${path.split("?")[0] ?? path}`;
}
