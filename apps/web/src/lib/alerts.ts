import "server-only";

import { query } from "@/lib/db";
import { EngineError } from "@/lib/engine";
import { getForecasts } from "@/lib/forecasts";
import { queryMetrics } from "@/lib/metrics";
import { presetRange, PRESETS, todayInMadrid, type PresetId } from "@/lib/periods";

/**
 * Avisos por umbral. No hay envío por correo: se comprueban al abrir la app y se enseñan en el
 * Resumen. El valor sale del motor con el ámbito de datos de quien mira, igual que cualquier cifra.
 */
export const FORECAST_SOURCES = {
  "prevision:tesoreria_minima": "Saldo mínimo de caja previsto a 13 semanas (escenario esperado)",
  "prevision:tesoreria_minima_prudente": "Saldo mínimo de caja previsto a 13 semanas (escenario prudente)",
} as const;
type ForecastSource = keyof typeof FORECAST_SOURCES;
const isForecast = (metric: string): metric is ForecastSource => metric in FORECAST_SOURCES;

export type Alert = {
  id: string;
  nombre: string;
  metrica: string;
  condicion: "menor" | "mayor";
  /** Importe exacto, como texto. */
  umbral: string;
  periodo: PresetId;
  activa: boolean;
};

export type AlertStatus = Alert & {
  /** Valor actual, o null si no hay dato o el usuario no puede verlo. */
  valor: string | null;
  unidad: string;
  metricaNombre: string;
  disparada: boolean;
  /** Por qué no se ha podido comprobar, si es el caso. */
  motivo: string | null;
};

type Row = { id: string; name: string; metric: string; condition: string; threshold: string; period: string; active: boolean };

const toAlert = (row: Row): Alert => ({
  id: row.id,
  nombre: row.name,
  metrica: row.metric,
  condicion: row.condition === "mayor" ? "mayor" : "menor",
  umbral: row.threshold,
  periodo: PRESETS.find((preset) => preset.id === row.period)?.id ?? "mes",
  activa: row.active,
});

export async function listAlerts(tenantId: string): Promise<Alert[]> {
  const rows = await query<Row>(
    "SELECT id, name, metric, condition, threshold::text AS threshold, period, active FROM alerts WHERE tenant_id = $1 ORDER BY created_at",
    [tenantId],
  );
  return rows.map(toAlert);
}

export const MAX_ALERTS = 20;

export async function createAlert(
  tenantId: string,
  userId: string,
  alert: { nombre: string; metrica: string; condicion: "menor" | "mayor"; umbral: string; periodo: PresetId },
): Promise<void> {
  await query(
    `INSERT INTO alerts (tenant_id, created_by, name, metric, condition, threshold, period)
     VALUES ($1, $2, $3, $4, $5, $6::numeric, $7)`,
    [tenantId, userId, alert.nombre, alert.metrica, alert.condicion, alert.umbral, alert.periodo],
  );
}

export async function setAlertActive(tenantId: string, id: string, active: boolean): Promise<void> {
  await query("UPDATE alerts SET active = $3 WHERE tenant_id = $1 AND id = $2", [tenantId, id, active]);
}

export async function deleteAlert(tenantId: string, id: string): Promise<void> {
  await query("DELETE FROM alerts WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
}

/** Compara dos decimales en texto sin pasar por coma flotante. Devuelve -1, 0 o 1. */
export function compareDecimals(a: string, b: string): number {
  const scaled = (value: string): bigint => {
    const negative = value.trim().startsWith("-");
    const [whole = "0", fraction = ""] = value.trim().replace(/^[-+]/, "").split(".");
    const digits = BigInt(`${whole || "0"}${fraction.padEnd(12, "0").slice(0, 12)}`);
    return negative ? -digits : digits;
  };
  const left = scaled(a);
  const right = scaled(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export function isTriggered(value: string | null, alert: Pick<Alert, "condicion" | "umbral">): boolean {
  if (value === null) return false;
  const order = compareDecimals(value, alert.umbral);
  return alert.condicion === "menor" ? order < 0 : order > 0;
}

async function currentValue(tenantId: string, alert: Alert, today: string): Promise<{ valor: string | null; unidad: string; nombre: string }> {
  if (isForecast(alert.metrica)) {
    const forecasts = await getForecasts(tenantId);
    const scenario = forecasts.tesoreria?.escenarios.find((item) => item.id === (alert.metrica.endsWith("prudente") ? "prudente" : "esperado"));
    return { valor: scenario?.saldo_minimo ?? null, unidad: "moneda", nombre: FORECAST_SOURCES[alert.metrica] };
  }
  const result = await queryMetrics(tenantId, { metricas: [alert.metrica], periodo: presetRange(alert.periodo, today) });
  const info = result.metadatos.metricas[alert.metrica];
  return { valor: result.filas[0]?.valores[alert.metrica] ?? null, unidad: info?.unidad ?? "moneda", nombre: info?.nombre ?? alert.metrica };
}

/** Estado de cada aviso con los datos de ahora. Un aviso que falla no impide ver los demás. */
export async function alertStatuses(tenantId: string, options: { onlyActive?: boolean } = {}): Promise<AlertStatus[]> {
  const today = todayInMadrid();
  const alerts = (await listAlerts(tenantId)).filter((alert) => !options.onlyActive || alert.activa);
  return Promise.all(
    alerts.map(async (alert): Promise<AlertStatus> => {
      try {
        const current = await currentValue(tenantId, alert, today);
        return {
          ...alert,
          valor: current.valor,
          unidad: current.unidad,
          metricaNombre: current.nombre,
          disparada: alert.activa && isTriggered(current.valor, alert),
          motivo: current.valor === null ? "Todavía no hay dato." : null,
        };
      } catch (error) {
        if (!(error instanceof EngineError)) throw error;
        return { ...alert, valor: null, unidad: "moneda", metricaNombre: alert.metrica, disparada: false, motivo: error.message };
      }
    }),
  );
}
