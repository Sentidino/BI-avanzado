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
