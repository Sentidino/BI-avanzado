import "server-only";

import { transaction, query } from "@/lib/db";

/** Comercial 0: el objetivo de toda la empresa. */
export const COMPANY = 0;

export type Targets = Record<number, Record<string, string>>;

/** Objetivos de un año: por comercial y mes (primer día del mes), importes como texto. */
export async function listTargets(tenantId: string, year: number): Promise<Targets> {
  const rows = await query<{ comercial_id: string; mes: string; importe: string }>(
    `SELECT comercial_id::text, to_char(mes, 'YYYY-MM-DD') AS mes, importe::text
       FROM sales_targets
      WHERE tenant_id = $1 AND mes >= make_date($2, 1, 1) AND mes < make_date($2 + 1, 1, 1)`,
    [tenantId, year],
  );
  const result: Targets = {};
  for (const row of rows) (result[Number(row.comercial_id)] ??= {})[row.mes] = row.importe;
  return result;
}

export type TargetEntry = { comercial: number; mes: string; importe: string | null };

/**
 * Guarda los objetivos de un año para los comerciales del formulario. Un importe vacío borra
 * el objetivo: «sin objetivo» no es lo mismo que un objetivo de cero.
 */
export async function saveTargets(tenantId: string, userId: string, year: number, entries: TargetEntry[]): Promise<number> {
  const people = [...new Set(entries.map((entry) => entry.comercial))];
  return transaction(async (run) => {
    await run(
      `DELETE FROM sales_targets
        WHERE tenant_id = $1 AND comercial_id = ANY($2::bigint[])
          AND mes >= make_date($3, 1, 1) AND mes < make_date($3 + 1, 1, 1)`,
      [tenantId, people, year],
    );
    let saved = 0;
    for (const entry of entries) {
      if (entry.importe === null) continue;
      await run(
        `INSERT INTO sales_targets (tenant_id, comercial_id, mes, importe, updated_by)
         VALUES ($1, $2, $3::date, $4::numeric, $5)`,
        [tenantId, entry.comercial, entry.mes, entry.importe, userId],
      );
      saved += 1;
    }
    return saved;
  });
}
