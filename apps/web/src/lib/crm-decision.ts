import "server-only";

import { ROLE_IDS, emptyDealMap, type DealMap, type DealMapInput, type Role, type State } from "@/lib/crm-decision-check";
import { query } from "@/lib/db";

/** Mapa de decisión guardado en la app. Odoo no lo tiene y la app no escribe en Odoo. */
export async function getDealMap(tenantId: string, oportunidad: number): Promise<DealMapInput> {
  const map = emptyDealMap();
  const roles = await query<{ papel: Role; persona: string | null; estado: State; fuente: string | null; fecha: string | null }>(
    `SELECT papel, persona, estado, fuente, to_char(fecha_confirmacion, 'YYYY-MM-DD') AS fecha
       FROM crm_participants WHERE tenant_id = $1 AND oportunidad_id = $2`,
    [tenantId, oportunidad],
  );
  for (const row of roles) {
    if (ROLE_IDS.includes(row.papel)) map.papeles[row.papel] = { persona: row.persona ?? "", estado: row.estado, fuente: row.fuente ?? "", fecha_confirmacion: row.fecha ?? "" };
  }
  const deal = await query<{
    necesidad: string | null;
    necesidad_estado: State;
    criterio: string | null;
    criterio_estado: State;
    compromiso_cliente: string | null;
    cliente_fecha: string | null;
    compromiso_propio: string | null;
    propio_fecha: string | null;
  }>(
    `SELECT necesidad, necesidad_estado, criterio, criterio_estado, compromiso_cliente,
            to_char(compromiso_cliente_fecha, 'YYYY-MM-DD') AS cliente_fecha, compromiso_propio,
            to_char(compromiso_propio_fecha, 'YYYY-MM-DD') AS propio_fecha
       FROM crm_deal_maps WHERE tenant_id = $1 AND oportunidad_id = $2`,
    [tenantId, oportunidad],
  );
  const row = deal[0];
  if (row) {
    map.necesidad = row.necesidad ?? "";
    map.necesidad_estado = row.necesidad_estado;
    map.criterio = row.criterio ?? "";
    map.criterio_estado = row.criterio_estado;
    map.compromiso_cliente = row.compromiso_cliente ?? "";
    map.compromiso_cliente_fecha = row.cliente_fecha ?? "";
    map.compromiso_propio = row.compromiso_propio ?? "";
    map.compromiso_propio_fecha = row.propio_fecha ?? "";
  }
  return map;
}

export async function saveDealMap(tenantId: string, userId: string, oportunidad: number, map: DealMap): Promise<void> {
  for (const papel of ROLE_IDS) {
    const role = map.papeles[papel];
    await query(
      `INSERT INTO crm_participants (tenant_id, oportunidad_id, papel, persona, estado, fuente, fecha_confirmacion, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (tenant_id, oportunidad_id, papel)
       DO UPDATE SET persona = EXCLUDED.persona, estado = EXCLUDED.estado, fuente = EXCLUDED.fuente,
                     fecha_confirmacion = EXCLUDED.fecha_confirmacion, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [tenantId, oportunidad, papel, role.persona, role.estado, role.fuente, role.fecha_confirmacion, userId],
    );
  }
  await query(
    `INSERT INTO crm_deal_maps (tenant_id, oportunidad_id, necesidad, necesidad_estado, criterio, criterio_estado,
                                compromiso_cliente, compromiso_cliente_fecha, compromiso_propio, compromiso_propio_fecha, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (tenant_id, oportunidad_id)
     DO UPDATE SET necesidad = EXCLUDED.necesidad, necesidad_estado = EXCLUDED.necesidad_estado, criterio = EXCLUDED.criterio,
                   criterio_estado = EXCLUDED.criterio_estado, compromiso_cliente = EXCLUDED.compromiso_cliente,
                   compromiso_cliente_fecha = EXCLUDED.compromiso_cliente_fecha, compromiso_propio = EXCLUDED.compromiso_propio,
                   compromiso_propio_fecha = EXCLUDED.compromiso_propio_fecha, updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [tenantId, oportunidad, map.necesidad, map.necesidad_estado, map.criterio, map.criterio_estado, map.compromiso_cliente, map.compromiso_cliente_fecha, map.compromiso_propio, map.compromiso_propio_fecha, userId],
  );
}
