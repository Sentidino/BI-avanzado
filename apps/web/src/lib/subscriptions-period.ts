import { presetRange, type PeriodRange } from "@/lib/periods";

/**
 * Periodos de «Suscripciones e instalaciones». Por defecto, el mes pasado: el último mes completo.
 * También admite un rango a medida (`desde` y `hasta` en la URL), de tres años como mucho.
 */
export const SUBSCRIPTION_PRESETS = [
  { id: "mes_pasado", label: "Mes pasado" },
  { id: "mes", label: "Este mes" },
  { id: "trimestre", label: "Este trimestre" },
  { id: "anio", label: "Este año" },
  { id: "12m", label: "Últimos 12 meses" },
] as const;

export type SubscriptionPreset = (typeof SUBSCRIPTION_PRESETS)[number]["id"];
export const DEFAULT_SUBSCRIPTION_PRESET: SubscriptionPreset = "mes_pasado";
/** El motor no admite más: tres años. */
export const MAX_DAYS = 3 * 366;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function validDate(value: string | undefined): value is string {
  if (!value || !ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function days(range: PeriodRange): number {
  return (Date.parse(`${range.hasta}T00:00:00Z`) - Date.parse(`${range.desde}T00:00:00Z`)) / 86_400_000;
}

/** `today` es la fecha de hoy en Madrid (AAAA-MM-DD). */
export function subscriptionRange(preset: SubscriptionPreset, today: string): PeriodRange {
  if (preset !== "mes_pasado") return presetRange(preset, today);
  const [y, m] = today.split("-").map(Number) as [number, number];
  const year = m === 1 ? y - 1 : y;
  const month = m === 1 ? 12 : m - 1;
  return { desde: iso(year, month, 1), hasta: iso(year, month, new Date(Date.UTC(year, month, 0)).getUTCDate()) };
}

/** Lee el periodo de la URL. Lo que no sea válido (fechas al revés, más de tres años) vuelve al mes pasado. */
export function parseSubscriptionPeriod(
  raw: Record<string, string | string[] | undefined>,
  today: string,
): { preset: SubscriptionPreset | "personalizado"; range: PeriodRange } {
  const desde = first(raw.desde);
  const hasta = first(raw.hasta);
  if (validDate(desde) && validDate(hasta) && desde <= hasta && days({ desde, hasta }) <= MAX_DAYS) {
    return { preset: "personalizado", range: { desde, hasta } };
  }
  const preset = SUBSCRIPTION_PRESETS.find((p) => p.id === first(raw.periodo))?.id ?? DEFAULT_SUBSCRIPTION_PRESET;
  return { preset, range: subscriptionRange(preset, today) };
}
