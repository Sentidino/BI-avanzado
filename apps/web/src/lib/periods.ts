/** Periodos del selector de fechas. Fechas ISO (AAAA-MM-DD), sin horas ni zonas. */
export type PeriodRange = { desde: string; hasta: string };

export const PRESETS = [
  { id: "mes", label: "Este mes" },
  { id: "trimestre", label: "Este trimestre" },
  { id: "anio", label: "Este año" },
  { id: "12m", label: "Últimos 12 meses" },
] as const;

export type PresetId = (typeof PRESETS)[number]["id"];
export const DEFAULT_PRESET: PresetId = "anio";

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** `today` es la fecha de hoy en Madrid (AAAA-MM-DD). */
export function presetRange(preset: PresetId, today: string): PeriodRange {
  const [y, m] = today.split("-").map(Number) as [number, number];
  switch (preset) {
    case "mes":
      return { desde: iso(y, m, 1), hasta: iso(y, m, lastDay(y, m)) };
    case "trimestre": {
      const start = m - ((m - 1) % 3);
      return { desde: iso(y, start, 1), hasta: iso(y, start + 2, lastDay(y, start + 2)) };
    }
    case "anio":
      return { desde: iso(y, 1, 1), hasta: iso(y, 12, 31) };
    case "12m": {
      const total = y * 12 + (m - 1) - 11;
      const sy = Math.floor(total / 12);
      const sm = (total % 12) + 1;
      return { desde: iso(sy, sm, 1), hasta: iso(y, m, lastDay(y, m)) };
    }
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string | undefined): value is string {
  if (!value || !ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Lee el periodo de la URL. Lo que no sea válido vuelve al periodo por defecto. */
export function parsePeriod(
  params: { periodo?: string; desde?: string; hasta?: string },
  today: string,
): { preset: PresetId | "personalizado"; range: PeriodRange } {
  if (validDate(params.desde) && validDate(params.hasta) && params.desde <= params.hasta) {
    return { preset: "personalizado", range: { desde: params.desde, hasta: params.hasta } };
  }
  const preset = PRESETS.find((p) => p.id === params.periodo)?.id ?? DEFAULT_PRESET;
  return { preset, range: presetRange(preset, today) };
}

/** Hoy en Madrid, como fecha ISO. */
export function todayInMadrid(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(now);
}
