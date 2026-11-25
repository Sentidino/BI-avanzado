"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { parseAccountFact } from "@/lib/crm-fit-check";
import { getCrmReport } from "@/lib/crm-reports";
import { query } from "@/lib/db";
import { EngineError } from "@/lib/engine";
import { clientIp } from "@/lib/request";
import { getCurrentUser } from "@/lib/session";

export type FactResult = { ok: boolean; message: string };

/** Datos de una cuenta que Odoo no tiene: plantilla, sector y zona. Se guardan en la app. */
export async function saveAccountFactAction(oportunidad: number, input: { plantilla: string; sector: string; zona: string }): Promise<FactResult> {
  const user = await getCurrentUser();
  if (!Number.isInteger(oportunidad) || oportunidad <= 0) return { ok: false, message: "Elige una cuenta." };
  const parsed = parseAccountFact({ plantilla: String(input?.plantilla ?? ""), sector: String(input?.sector ?? ""), zona: String(input?.zona ?? "") });
  if (!parsed.ok) return { ok: false, message: parsed.error };
  try {
    // La cuenta tiene que estar en la cola que este usuario puede ver.
    const report = await getCrmReport(user.tenantId, "prioridad");
    const visible = report.tablas.find((table) => table.id === "cola")?.filas.some((row) => row.oportunidad_id === oportunidad);
    if (!visible) return { ok: false, message: "Esa cuenta no está en tu cola." };
    const fact = parsed.value;
    await query(
      `INSERT INTO crm_account_facts (tenant_id, oportunidad_id, plantilla, sector, zona, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (tenant_id, oportunidad_id)
       DO UPDATE SET plantilla = EXCLUDED.plantilla, sector = EXCLUDED.sector, zona = EXCLUDED.zona, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [user.tenantId, oportunidad, fact.plantilla, fact.sector, fact.zona, user.id],
    );
    await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.cuenta.datos", entity: "crm.lead", entityId: String(oportunidad), detail: { plantilla: fact.plantilla !== null, sector: fact.sector !== null, zona: fact.zona !== null }, ip: await clientIp() });
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  revalidatePath("/crm/informes/prioridad");
  return { ok: true, message: "Datos de la cuenta guardados." };
}
