/** Formato es-ES para toda la interfaz. */
const LOCALE = "es-ES";
const TIME_ZONE = "Europe/Madrid";

const dateTime = new Intl.DateTimeFormat(LOCALE, {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: TIME_ZONE,
});

const integer = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0, useGrouping: "always" });

export function formatDateTime(value: string | Date): string {
  return dateTime.format(typeof value === "string" ? new Date(value) : value);
}

export function formatInteger(value: number): string {
  return integer.format(value);
}

const money = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: "always",
});

/** Importe que llega como texto decimal ("1234.50") -> "1.234,50". Solo para dibujar. */
export function formatAmount(value: string): string {
  return money.format(Number(value));
}

const month = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" });

/** "2026-02-01" -> "febrero de 2026". */
export function formatMonth(value: string): string {
  return month.format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

/** Duración legible: 42 s, 3 min 5 s, 1 h 12 min. */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes} min ${total % 60} s`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const euros = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
  useGrouping: "always",
});
const eurosExact = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: "always",
});
const compact = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1, useGrouping: "always" });
const oneDecimal = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  useGrouping: "always",
});
const shortMonth = new Intl.DateTimeFormat(LOCALE, { month: "short", timeZone: "UTC" });
const shortMonthYear = new Intl.DateTimeFormat(LOCALE, { month: "short", year: "2-digit", timeZone: "UTC" });
const dayMonthYear = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeZone: "UTC" });

const utc = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00Z`);

/** Signo menos tipográfico (−), igual de ancho que el más: las cifras negativas se leen mejor. */
const minus = (text: string) => text.replace("-", "\u2212");

/** "1234.5" -> "1.235 €". Para titulares y gráficas; el detalle usa formatEurosExact. */
export function formatEuros(value: string | number): string {
  return minus(euros.format(Number(value)));
}

/** "1234.5" -> "1.234,50 €". */
export function formatEurosExact(value: string | number): string {
  return minus(eurosExact.format(Number(value)));
}

/** Ejes de gráficas: 1.250.000 -> "1,3 M€", 45.800 -> "45,8 k€", 950 -> "950 €". */
export function formatEurosCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return minus(`${compact.format(value / 1_000_000)} M€`);
  if (abs >= 10_000) return minus(`${compact.format(value / 1_000)} k€`);
  return minus(euros.format(value));
}

export function formatPercent(value: string | number): string {
  return minus(`${oneDecimal.format(Number(value))} %`);
}

export function formatDays(value: string | number): string {
  return `${integer.format(Math.round(Number(value)))} días`;
}

export function formatDecimal(value: string | number): string {
  return minus(oneDecimal.format(Number(value)));
}

/** "2026-02-01" -> "feb". */
export function formatMonthShort(value: string): string {
  return shortMonth.format(utc(value)).replace(".", "");
}

/** "2026-02-01" -> "feb 26". */
export function formatMonthYearShort(value: string): string {
  return shortMonthYear.format(utc(value)).replace(".", "");
}

/** "2026-02-01" -> "1 feb 2026". */
export function formatDate(value: string): string {
  return dayMonthYear.format(utc(value));
}

export type Unit = "moneda" | "porcentaje" | "dias" | "unidades" | "veces" | "mes" | "meses";

/** Valor de una métrica con su unidad. `null` se muestra como raya: no se inventa un cero. */
export function formatValue(value: string | null, unit: Unit): string {
  if (value === null) return "—";
  switch (unit) {
    case "moneda":
      return formatEuros(value);
    case "porcentaje":
      return formatPercent(value);
    case "dias":
      return formatDays(value);
    case "mes":
      return formatMonth(value);
    case "meses":
      return `${formatDecimal(value)} meses`;
    case "veces":
      return `${formatDecimal(value)} ×`;
    default:
      return formatInteger(Number(value));
  }
}

/** Etiqueta de un periodo según su detalle: "feb 26", "T1 26" o "2026". */
export function formatPeriod(value: string, grain: "mes" | "trimestre" | "anio"): string {
  if (grain === "anio") return value.slice(0, 4);
  if (grain === "trimestre") {
    return `T${Math.floor((Number(value.slice(5, 7)) - 1) / 3) + 1} ${value.slice(2, 4)}`;
  }
  return formatMonthYearShort(value);
}

/** Igual, en largo, para tooltips y tablas: "febrero de 2026", "1.er trimestre de 2026", "2026". */
export function formatPeriodLong(value: string, grain: "mes" | "trimestre" | "anio"): string {
  if (grain === "anio") return value.slice(0, 4);
  if (grain === "trimestre") {
    return `Trimestre ${Math.floor((Number(value.slice(5, 7)) - 1) / 3) + 1} de ${value.slice(0, 4)}`;
  }
  return formatMonth(value);
}
