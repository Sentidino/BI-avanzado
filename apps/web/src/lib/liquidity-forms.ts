/**
 * Formulario de Ajustes → Liquidez, sin acceso a datos, para poder probarlo. Los importes se leen
 * como texto decimal («150.000,50» → «150000.50»): nunca pasan por un número de coma flotante.
 */
import type { Parsed } from "@/lib/project-forms";

export const LIQUIDITY_KINDS = ["reserva", "linea", "restringida"] as const;
export type LiquidityKind = (typeof LIQUIDITY_KINDS)[number];

export const LIQUIDITY_LABELS: Record<LiquidityKind, string> = {
  reserva: "Reserva operativa",
  linea: "Línea de crédito",
  restringida: "Caja restringida",
};

export type LiquidityInput = {
  tipo: LiquidityKind;
  nombre: string;
  importe: string;
  dispuesto?: string;
  elegible: boolean;
  vigente_desde: string;
  vigente_hasta?: string;
  nota?: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Importe en euros escrito a la española: admite puntos de millar y coma decimal («150.000,5»), o
 * solo punto decimal («150000.5»). Devuelve texto con dos decimales, o null si no es un importe.
 */
export function amountText(raw: string): string | null {
  const text = raw.trim().replace(/\s|€/g, "");
  if (!text) return null;
  let normal: string;
  if (text.includes(",")) {
    // Con coma decimal, los puntos solo pueden ser separadores de millar bien puestos.
    const [whole = "", decimals = "", ...rest] = text.split(",");
    if (rest.length || !/^(\d{1,3}(\.\d{3})*|\d+)$/.test(whole)) return null;
    normal = `${whole.replaceAll(".", "")}.${decimals}`;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    normal = text.replaceAll(".", ""); // «150.000»: miles, no 150 con tres decimales
  } else {
    normal = text;
  }
  const match = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(normal);
  if (!match) return null;
  return `${String(BigInt(match[1]!))}.${(match[2] ?? "").padEnd(2, "0")}`;
}

/** Compara dos importes en texto con dos decimales sin pasar por coma flotante. */
function cents(amount: string): bigint {
  return BigInt(amount.replace(".", ""));
}

export function parseLiquidityForm(form: FormData): Parsed<LiquidityInput> {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const tipo = text("tipo") as LiquidityKind;
  if (!LIQUIDITY_KINDS.includes(tipo)) return { ok: false, message: "Elige qué quieres registrar: reserva, línea de crédito o caja restringida." };
  const nombre = text("nombre").slice(0, 120) || LIQUIDITY_LABELS[tipo];
  const importe = amountText(text("importe"));
  if (importe === null) return { ok: false, message: "El importe tiene que ser una cantidad en euros, con dos decimales como mucho." };
  const vigente_desde = text("vigente_desde");
  if (!validDate(vigente_desde)) return { ok: false, message: "Indica desde qué fecha vale este dato." };
  const until = text("vigente_hasta");
  if (until && !validDate(until)) return { ok: false, message: "La fecha de fin no es válida." };
  if (until && until < vigente_desde) return { ok: false, message: "La fecha de fin no puede ser anterior a la de inicio." };
  const value: LiquidityInput = { tipo, nombre, importe, elegible: true, vigente_desde };
  if (until) value.vigente_hasta = until;
  const nota = text("nota").slice(0, 300);
  if (nota) value.nota = nota;
  if (tipo === "linea") {
    const drawn = text("dispuesto") ? amountText(text("dispuesto")) : "0.00";
    if (drawn === null) return { ok: false, message: "Lo dispuesto tiene que ser una cantidad en euros." };
    if (cents(drawn) > cents(importe)) return { ok: false, message: "Lo dispuesto no puede superar el límite de la línea." };
    value.dispuesto = drawn;
    value.elegible = form.get("elegible") === "on";
  }
  return { ok: true, value };
}
