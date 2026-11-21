/**
 * Verificación de cifras: cada número que el asistente escribe tiene que salir de una herramienta.
 * Aquí no se calcula nada de negocio; solo se comparan los números del texto con los de los datos.
 */
export type TextNumber = {
  /** Tal como aparece en el texto: "1.234,56 €", "12,5 %", "45,8 k€". */
  raw: string;
  value: number;
  /** Decimales escritos, para saber a qué precisión se redondeó. */
  decimals: number;
  /** 1, 1.000 (k, mil) o 1.000.000 (M, millones). */
  scale: number;
  unit: "moneda" | "porcentaje" | "otro";
};

const NUMBER =
  /(?<![\w.,])([-−]?)(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?)(?:\s?(k\s?€|M\s?€|millones(?: de)?(?: euros| €)?|mil(?:es)?\b(?: de)?(?: euros| €)?|€|euros|%|por ciento))?(?![\d])/g;

/** Números de un texto en español. Las fechas tipo 2026-01-31 y 31/01/2026 no cuentan. */
export function extractNumbers(text: string): TextNumber[] {
  const clean = text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, " ");
  const found: TextNumber[] = [];
  for (const match of clean.matchAll(NUMBER)) {
    const [raw, sign, digits, suffix] = match as unknown as [string, string, string, string | undefined];
    const [whole, fraction = ""] = digits.split(",");
    const magnitude = Number(`${(whole ?? "").replaceAll(".", "")}.${fraction || "0"}`);
    if (!Number.isFinite(magnitude)) continue;
    const s = (suffix ?? "").toLowerCase();
    const million = s.startsWith("millones") || /^m\s?€/.test(s);
    const thousand = s.startsWith("k") || (s.startsWith("mil") && !million);
    const scale = million ? 1_000_000 : thousand ? 1_000 : 1;
    found.push({
      raw: raw.trim(),
      value: (sign ? -1 : 1) * magnitude,
      decimals: fraction.length,
      scale,
      unit: s.includes("%") || s.includes("por ciento") ? "porcentaje" : s ? "moneda" : "otro",
    });
  }
  return found;
}

/**
 * Todos los números que aparecen en los resultados de las herramientas: valores de métricas,
 * recuentos de filas y los que van dentro de nombres y fechas ("0-30 días", "2026-01-31").
 */
export function collectNumbers(data: unknown, into: Set<number> = new Set()): Set<number> {
  if (typeof data === "number" && Number.isFinite(data)) into.add(data);
  else if (typeof data === "string") {
    if (/^-?\d+(\.\d+)?$/.test(data)) into.add(Number(data));
    else for (const part of data.match(/\d+(?:[.,]\d+)?/g) ?? []) into.add(Number(part.replace(",", ".")));
  } else if (Array.isArray(data)) {
    into.add(data.length);
    for (const item of data) collectNumbers(item, into);
  } else if (data && typeof data === "object") {
    for (const value of Object.values(data)) collectNumbers(value, into);
  }
  return into;
}

/** ¿Algún dato, redondeado como lo está el número del texto, coincide con él? El signo no cuenta. */
export function isSupported(number: TextNumber, known: Iterable<number>): boolean {
  const shown = Math.abs(number.value);
  const tolerance = 0.5 * 10 ** -number.decimals + 1e-9;
  for (const candidate of known) {
    if (Math.abs(Math.abs(candidate) / number.scale - shown) <= tolerance) return true;
  }
  return false;
}

export type Verification = { ok: boolean; unsupported: string[]; checked: number };

/**
 * Comprueba un texto contra los datos. No se exigen: los números que el usuario ya escribió en su
 * pregunta o que venían en el contexto, ni los enteros pequeños sin unidad (ordinales, «tres»,
 * «los 12 meses»).
 */
export function verifyNumbers(text: string, toolData: unknown[], given: string): Verification {
  const known = new Set<number>();
  for (const item of toolData) collectNumbers(item, known);
  const fromUser = extractNumbers(given).map((n) => Math.abs(n.value * n.scale));
  const unsupported: string[] = [];
  let checked = 0;
  for (const number of extractNumbers(text)) {
    const absolute = Math.abs(number.value * number.scale);
    if (number.unit === "otro" && number.decimals === 0 && absolute <= 12) continue;
    if (fromUser.includes(absolute)) continue;
    checked += 1;
    if (!isSupported(number, known)) unsupported.push(number.raw);
  }
  return { ok: unsupported.length === 0, unsupported: [...new Set(unsupported)], checked };
}
