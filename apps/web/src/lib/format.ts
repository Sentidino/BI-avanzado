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
