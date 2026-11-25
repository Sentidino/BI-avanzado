/**
 * Encaje de las cuentas (informe 10): criterio de cada cliente y datos de cada cuenta.
 * Validación sin acceso a datos, para probarla.
 */

/** «Distribución, Alimentación\nHORECA» -> lista sin vacíos ni repetidos (sin distinguir mayúsculas). */
export function parseList(value: string, max = 30): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const piece of value.split(/[\n,;]+/)) {
    const item = piece.trim().replace(/\s+/g, " ").slice(0, 80);
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

const whole = (value: string): number | null | "invalid" => {
  const text = value.trim();
  if (text === "") return null;
  return /^\d{1,7}$/.test(text) ? Number(text) : "invalid";
};

export type FitConfig = { sectores: string[]; zonas: string[]; plantilla_min: number | null; plantilla_max: number | null; interes_dias: number };
export type FitConfigInput = { sectores: string; zonas: string; plantilla_min: string; plantilla_max: string; interes_dias: string };

export function parseFitConfig(input: FitConfigInput): { ok: true; value: FitConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const min = whole(input.plantilla_min);
  const max = whole(input.plantilla_max);
  const days = whole(input.interes_dias);
  if (min === "invalid" || max === "invalid") errors.push("La plantilla se escribe con números enteros, sin puntos.");
  else if (min !== null && max !== null && min > max) errors.push("La plantilla mínima no puede ser mayor que la máxima.");
  if (days === "invalid" || days === null || days < 1 || days > 365) errors.push("La vigencia del interés va de 1 a 365 días.");
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { sectores: parseList(input.sectores), zonas: parseList(input.zonas), plantilla_min: min as number | null, plantilla_max: max as number | null, interes_dias: days as number } };
}

export type AccountFact = { plantilla: number | null; sector: string | null; zona: string | null };

export function parseAccountFact(input: { plantilla: string; sector: string; zona: string }): { ok: true; value: AccountFact } | { ok: false; error: string } {
  const staff = whole(input.plantilla);
  if (staff === "invalid") return { ok: false, error: "La plantilla se escribe con un número entero, sin puntos." };
  const clean = (value: string) => value.trim().replace(/\s+/g, " ").slice(0, 120) || null;
  return { ok: true, value: { plantilla: staff, sector: clean(input.sector), zona: clean(input.zona) } };
}

/** Horario laborable y objetivo de primera atención (informe 13). */
export type ResponseConfig = { hora_inicio: number; hora_fin: number; objetivo_min: number; objetivos: Record<string, number> };
export type ResponseConfigInput = { hora_inicio: string; hora_fin: string; objetivo_min: string; objetivos: string };

/** «Web: 60\nFeria: 480» -> objetivo en minutos laborables de cada canal. */
export function parseResponseConfig(input: ResponseConfigInput): { ok: true; value: ResponseConfig } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const start = whole(input.hora_inicio);
  const end = whole(input.hora_fin);
  const target = whole(input.objetivo_min);
  if (typeof start !== "number" || typeof end !== "number" || start < 0 || end > 24 || start >= end) errors.push("El horario va de una hora a otra posterior, entre 0 y 24.");
  if (typeof target !== "number" || target < 1 || target > 100000) errors.push("El objetivo general se escribe en minutos laborables, con un número entero mayor que cero.");
  const channels: Record<string, number> = {};
  for (const line of input.objetivos.split("\n")) {
    if (!line.trim()) continue;
    const match = /^(.+?)\s*[:=]\s*(\d{1,6})\s*$/.exec(line.trim());
    if (!match || Number(match[2]) < 1) {
      errors.push(`No entiendo «${line.trim().slice(0, 60)}»: escribe «Canal: minutos».`);
      continue;
    }
    channels[match[1]!.trim().slice(0, 80)] = Number(match[2]);
  }
  if (Object.keys(channels).length > 40) errors.push("Demasiados canales: 40 como mucho.");
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { hora_inicio: start as number, hora_fin: end as number, objetivo_min: target as number, objetivos: channels } };
}
