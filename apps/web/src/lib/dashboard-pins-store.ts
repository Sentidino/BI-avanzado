import "server-only";

import { transaction, query } from "@/lib/db";
import { MAX_PINS, type Pin } from "@/lib/dashboard-pins";

/** Elementos que un usuario ha fijado en «Mi dashboard», en el orden en que los fijó. */
export async function listPins(userId: string): Promise<Pin[]> {
  const rows = await query<{ report_slug: string; element_id: string }>(
    "SELECT report_slug, element_id FROM dashboard_pins WHERE user_id = $1 ORDER BY id",
    [userId],
  );
  return rows.map((row) => ({ slug: row.report_slug, id: row.element_id }));
}

export type AddResult = "added" | "already" | "full";

/** Fija un elemento. Repetirlo no hace nada; con el tope alcanzado no se añade. */
export async function addPin(tenantId: string, userId: string, pin: Pin): Promise<AddResult> {
  return transaction(async (run) => {
    // El bloqueo de la fila del usuario evita que dos peticiones a la vez pasen el tope.
    await run("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const existing = await run<{ id: string }>("SELECT id FROM dashboard_pins WHERE user_id = $1 AND report_slug = $2 AND element_id = $3", [userId, pin.slug, pin.id]);
    if (existing.length) return "already";
    const [count] = await run<{ n: string }>("SELECT count(*)::text AS n FROM dashboard_pins WHERE user_id = $1", [userId]);
    if (Number(count?.n ?? 0) >= MAX_PINS) return "full";
    await run("INSERT INTO dashboard_pins (tenant_id, user_id, report_slug, element_id) VALUES ($1, $2, $3, $4)", [tenantId, userId, pin.slug, pin.id]);
    return "added";
  });
}

/** Quita un elemento fijado. Solo de este usuario. */
export async function removePins(userId: string, pins: readonly Pin[]): Promise<number> {
  let removed = 0;
  for (const pin of pins) {
    const rows = await query<{ id: string }>("DELETE FROM dashboard_pins WHERE user_id = $1 AND report_slug = $2 AND element_id = $3 RETURNING id", [userId, pin.slug, pin.id]);
    removed += rows.length;
  }
  return removed;
}
