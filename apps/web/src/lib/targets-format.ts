/**
 * Importes escritos a mano en formato español («12.000», «12.000,50», «1500,5») a texto
 * decimal para PostgreSQL («12000.00»). Nunca pasa por float: es dinero.
 */
export type ParsedAmount = { ok: true; value: string | null } | { ok: false; error: string };

const PATTERN = /^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/;

export function parseAmount(raw: string): ParsedAmount {
  const text = raw.trim().replace(/\s|€/g, "");
  if (text === "") return { ok: true, value: null };
  if (!PATTERN.test(text)) return { ok: false, error: `«${raw.trim()}» no es un importe válido. Escribe, por ejemplo, 12.000 o 12.000,50.` };
  const [whole = "0", cents = ""] = text.replace(/\./g, "").split(",");
  const normalized = `${BigInt(whole)}.${cents.padEnd(2, "0")}`;
  if (whole.length > 15) return { ok: false, error: `«${raw.trim()}» es demasiado grande.` };
  return { ok: true, value: normalized };
}

/** «12000.00» -> «12.000» y «12000.50» -> «12.000,50», para mostrar lo guardado en el campo. */
export function formatAmountInput(value: string | null): string {
  if (value === null) return "";
  const [whole = "0", cents = "00"] = value.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return cents === "00" ? grouped : `${grouped},${cents.padEnd(2, "0").slice(0, 2)}`;
}

/** Primer día de cada mes de un año, como texto ISO. */
export function monthsOf(year: number): string[] {
  return Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, "0")}-01`);
}
