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
