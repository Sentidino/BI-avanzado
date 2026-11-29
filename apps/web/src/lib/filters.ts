import { DEFAULT_PRESET, parsePeriod, type PeriodRange, type PresetId } from "@/lib/periods";

/** Estado de los filtros de un dashboard. Vive entero en la URL: un enlace reproduce la vista. */
export const COMPARISONS = [
  { id: "periodo_anterior", label: "Periodo anterior" },
  { id: "anio_anterior", label: "Mismo periodo del año anterior" },
] as const;
export type Comparison = (typeof COMPARISONS)[number]["id"];

export const GRAINS = [
  { id: "mes", label: "Mes" },
  { id: "trimestre", label: "Trimestre" },
  { id: "anio", label: "Año" },
] as const;
export type Grain = (typeof GRAINS)[number]["id"];

/** Filtros cruzados: los pone un clic en una gráfica y se quitan con otro. */
export const CROSS_KEYS = [
  "linea",
  "cuenta",
  "contacto",
  "cliente",
  "proveedor",
  "comercial",
  "producto",
  "categoria",
] as const;
export type CrossKey = (typeof CROSS_KEYS)[number];
const TEXT_KEYS: ReadonlySet<CrossKey> = new Set(["linea"]);

export type FilterState = {
  preset: PresetId | "personalizado";
  range: PeriodRange;
  comparison: Comparison;
  grain: Grain;
  company: number | null;
  cross: Partial<Record<CrossKey, string>>;
};

type Raw = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * `company` es la empresa seleccionada en la cabecera (ver `lib/company`): ya no viaja en la URL,
 * para que no se pierda al cambiar de pantalla ni un enlace viejo enseñe otra empresa.
 */
export function parseFilters(raw: Raw, today: string, company: number | null = null): FilterState {
  const { preset, range } = parsePeriod(
    { periodo: first(raw.periodo), desde: first(raw.desde), hasta: first(raw.hasta) },
    today,
  );
  const comparison = COMPARISONS.find((c) => c.id === first(raw.comparar))?.id ?? "periodo_anterior";
  const grain = GRAINS.find((g) => g.id === first(raw.detalle))?.id ?? "mes";
  const cross: FilterState["cross"] = {};
  for (const key of CROSS_KEYS) {
    const value = first(raw[key]);
    if (!value) continue;
    // Identificadores numéricos, salvo las líneas de informe, que son nombres cortos.
    if (TEXT_KEYS.has(key) ? /^[a-z_]{1,40}$/.test(value) : /^\d{1,12}$/.test(value)) cross[key] = value;
  }
  return { preset, range, comparison, grain, company, cross };
}

/** URL de la misma vista con algún cambio. `null` en un filtro cruzado lo quita. */
export function filterHref(
  path: string,
  state: FilterState,
  patch: {
    preset?: PresetId;
    /** Rango concreto: lo usa la profundización de año a trimestre a mes. */
    range?: PeriodRange;
    comparison?: Comparison;
    grain?: Grain;
    cross?: Partial<Record<CrossKey, string | null>>;
    hash?: string;
  } = {},
): string {
  const params = new URLSearchParams();
  if (patch.range) {
    params.set("desde", patch.range.desde);
    params.set("hasta", patch.range.hasta);
  } else if (patch.preset) params.set("periodo", patch.preset);
  else if (state.preset === "personalizado") {
    params.set("desde", state.range.desde);
    params.set("hasta", state.range.hasta);
  } else params.set("periodo", state.preset);
  const comparison = patch.comparison ?? state.comparison;
  if (comparison !== "periodo_anterior") params.set("comparar", comparison);
  const grain = patch.grain ?? state.grain;
  if (grain !== "mes") params.set("detalle", grain);
  for (const key of CROSS_KEYS) {
    const value = patch.cross && key in patch.cross ? patch.cross[key] : state.cross[key];
    if (value) params.set(key, value);
  }
  return `${path}?${params.toString()}${patch.hash ? `#${patch.hash}` : ""}`;
}

/** Filtros para el motor: la empresa y los filtros cruzados que la consulta admita. */
export function engineFilters(
  state: FilterState,
  allow: readonly CrossKey[] = [],
): Record<string, (number | string)[]> {
  const filters: Record<string, (number | string)[]> = {};
  if (state.company) filters.empresa = [state.company];
  for (const key of allow) {
    const value = state.cross[key];
    if (value) filters[key] = [TEXT_KEYS.has(key) ? value : Number(value)];
  }
  return filters;
}

const QUARTER_NAMES = ["primer", "segundo", "tercer", "cuarto"] as const;
const MONTH_LAST = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Nivel superior al periodo actual, para «subir» después de profundizar: de un mes a su
 * trimestre (por meses) y de un trimestre a su año (por trimestres). Sin nivel superior, null.
 */
export function parentPeriod(state: FilterState): { range: PeriodRange; grain: Grain; label: string } | null {
  const { desde, hasta } = state.range;
  const [y, m, d] = desde.split("-").map(Number) as [number, number, number];
  if (d !== 1 || hasta.slice(0, 4) !== desde.slice(0, 4)) return null;
  const endMonth = Number(hasta.slice(5, 7));
  if (Number(hasta.slice(8, 10)) !== MONTH_LAST(y, endMonth)) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (endMonth === m) {
    const start = m - ((m - 1) % 3);
    const q = (start - 1) / 3;
    return { range: { desde: `${y}-${pad(start)}-01`, hasta: `${y}-${pad(start + 2)}-${MONTH_LAST(y, start + 2)}` }, grain: "mes", label: `${QUARTER_NAMES[q]} trimestre de ${y}` };
  }
  if (endMonth === m + 2 && (m - 1) % 3 === 0) {
    return { range: { desde: `${y}-01-01`, hasta: `${y}-12-31` }, grain: "trimestre", label: String(y) };
  }
  return null;
}

/** Si la vista se aparta de la inicial: otro periodo, comparación, detalle o filtros. La empresa es global y no cuenta. */
export function isCustomized(state: FilterState): boolean {
  return (
    state.preset !== DEFAULT_PRESET ||
    state.comparison !== "periodo_anterior" ||
    state.grain !== "mes" ||
    Object.keys(state.cross).length > 0
  );
}
