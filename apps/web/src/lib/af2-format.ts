/** Texto de un valor de un paquete de «Análisis financiero II», según su unidad. Sin acceso a datos. */
import type { Af2Fact, Af2Package, Unit } from "@/lib/af2-package";
import { formatEurosExact, formatInteger, formatPercent } from "@/lib/format";

/** Lo que se enseña cuando falta el dato: nunca un cero. */
export const PENDING = "Pendiente";

const plural = (value: number, one: string, other: string) => `${formatInteger(value)} ${value === 1 ? one : other}`;

/** «160000.00» + moneda → «160.000,00 €»; null → «Pendiente». */
export function formatValue(value: string | null, unit: Unit): string {
  if (value === null) return PENDING;
  const number = Number(value);
  switch (unit) {
    case "moneda":
      return formatEurosExact(value);
    case "porcentaje":
      return formatPercent(number);
    case "puntos":
      return `${number.toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 2 })} puntos`;
    case "veces":
      return `${number.toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 2 })} veces`;
    case "dias":
      return plural(number, "día", "días");
    case "semanas":
      return plural(number, "semana", "semanas");
    case "meses":
      return plural(number, "mes", "meses");
    case "unidades":
      return formatInteger(number);
  }
}

/** Un hecho que señala una semana («8» en semanas) se lee «Semana 8», no «8 semanas». */
export function formatWeek(value: string | null): string {
  return value === null ? PENDING : `Semana ${formatInteger(Number(value))}`;
}

/** Hechos que señalan una semana concreta (la del mínimo, la primera en negativo…), no una cantidad de semanas. */
const WEEK_POSITION = /_(argmin|primera_[a-z_]+|recuperacion)$/;

/** El valor de un hecho, tal como se enseña. */
export function formatFact(fact: Pick<Af2Fact, "id" | "valor" | "unidad">): string {
  return fact.unidad === "semanas" && WEEK_POSITION.test(fact.id) ? formatWeek(fact.valor) : formatValue(fact.valor, fact.unidad);
}

export const NATURE_LABELS: Record<Af2Fact["naturaleza"], string> = { observado: "Dato real", estimado: "Previsión", declarado: "Dato registrado a mano" };

export const STATUS_LABELS: Record<Af2Package["estado"], string> = { ok: "Completo", partial: "Parcial", missing: "Sin datos suficientes" };
