/**
 * Simulador de un análisis de «Análisis financiero II» (AF2-08): mover cobros a otra semana, para ver
 * cómo cambia el colchón sobre la reserva. Es una copia: no cambia Odoo ni las cifras del análisis
 * abierto. Sin acceso a datos: convierte lo que elige la persona en supuestos del motor y compara.
 */
import { formatFact, PENDING } from "@/lib/af2-format";
import { fact, type Af2Package } from "@/lib/af2-package";
import { weeks, parseAmount } from "@/lib/af2-conversation";

export const MAX_MOVES = 3;
const HORIZON = 13;

/** Un cobro que puede moverse: una partida de cobro del horizonte, con su clave del motor. */
export type Cobro = { clave: string; concepto: string; semana: number; importe: string; fecha: string };

/** Lo que elige la persona para un movimiento. El importe, si lo hay, es la parte que se mueve. */
export type MoveDraft = { clave: string; semanaDestino: number; importe: string | null };

/** Un supuesto tal como lo guarda el motor (tipo mover). */
export type MoveRequest = { tipo: "mover"; clave: string; a_fecha: string; importe: string | null };

const isCollection = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** Los cobros del horizonte que se pueden mover, del mayor al menor. */
export function cobrosMovibles(pkg: Af2Package): Cobro[] {
  const cobros: Cobro[] = [];
  for (const item of pkg.evidencias) {
    const ref = item.referencia;
    if (!isCollection(ref)) continue;
    const tipo = ref.tipo;
    if (tipo !== "cobros" && tipo !== "cobros_recurrentes") continue;
    const semana = Number(ref.semana);
    const clave = typeof ref.clave === "string" ? ref.clave : null;
    const importe = typeof ref.importe === "string" ? ref.importe : null;
    const fecha = typeof ref.fecha === "string" ? ref.fecha : null;
    if (!clave || !importe || !fecha || !Number.isInteger(semana) || semana < 1 || semana > HORIZON) continue;
    if (Number(importe) <= 0) continue;
    cobros.push({ clave, concepto: item.etiqueta, semana, importe, fecha });
  }
  return cobros.sort((a, b) => Number(b.importe) - Number(a.importe) || a.clave.localeCompare(b.clave));
}

/**
 * Traduce los movimientos elegidos a supuestos del motor. Cada destino es el último día de su semana
 * (así cae en esa semana). Devuelve los motivos si algo no cuadra: nunca un supuesto a medias.
 */
export function buildMoves(drafts: MoveDraft[], pkg: Af2Package): { ok: true; moves: MoveRequest[]; textos: string[] } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const cobros = new Map(cobrosMovibles(pkg).map((item) => [item.clave, item] as const));
  const list = weeks(pkg);
  if (drafts.length === 0) errors.push("Elige al menos un cobro que mover.");
  if (drafts.length > MAX_MOVES) errors.push(`Como máximo ${MAX_MOVES} movimientos.`);
  const moves: MoveRequest[] = [];
  const textos: string[] = [];
  drafts.forEach((draft, index) => {
    const where = `Movimiento ${index + 1}`;
    const cobro = cobros.get(draft.clave);
    if (!cobro) {
      errors.push(`${where}: ese cobro no está en el horizonte del análisis.`);
      return;
    }
    if (!Number.isInteger(draft.semanaDestino) || draft.semanaDestino < 1 || draft.semanaDestino > HORIZON) {
      errors.push(`${where}: la semana de destino tiene que estar entre la 1 y la ${HORIZON}.`);
      return;
    }
    if (draft.semanaDestino === cobro.semana) {
      errors.push(`${where}: el cobro ya cae en la semana ${cobro.semana}.`);
      return;
    }
    let importe: string | null = null;
    if (draft.importe !== null && draft.importe.trim() !== "") {
      const parsed = parseAmount(draft.importe);
      if (parsed === null || Number(parsed) <= 0) {
        errors.push(`${where}: el importe tiene que ser una cantidad positiva.`);
        return;
      }
      if (Number(parsed) > Number(cobro.importe)) {
        errors.push(`${where}: el importe supera el cobro de ${cobro.concepto}.`);
        return;
      }
      // Mover todo el cobro es mover la partida entera: no hace falta un importe.
      importe = Number(parsed) === Number(cobro.importe) ? null : parsed;
    }
    const destino = list[draft.semanaDestino - 1];
    if (!destino) {
      errors.push(`${where}: no hay semana ${draft.semanaDestino} en el análisis.`);
      return;
    }
    moves.push({ tipo: "mover", clave: cobro.clave, a_fecha: destino.date, importe });
    const cantidad = importe ?? cobro.importe;
    textos.push(`Mover ${cantidad} € de «${cobro.concepto}» de la semana ${cobro.semana} a la ${draft.semanaDestino}.`);
  });
  if (errors.length) return { ok: false, errors: errors.slice(0, 6) };
  return { ok: true, moves, textos };
}

/** Filas de comparación: el análisis base y el mismo análisis con el cambio, del mismo corte. */
export function comparison(sim: Af2Package): { label: string; base: string; simulado: string }[] {
  const value = (id: string) => {
    const item = fact(sim, id);
    return item ? formatFact(item) : PENDING;
  };
  // Un hecho condicional que no está es que no ocurre; los demás son pendientes si faltan.
  const conditional = (id: string) => (fact(sim, id) ? formatFact(fact(sim, id)!) : "No ocurre");
  return [
    { label: "Menor colchón sobre la reserva", base: value("base_min"), simulado: value("downside_min") },
    { label: "Semana del menor colchón", base: value("base_argmin"), simulado: value("downside_argmin") },
    { label: "Semanas por debajo de la reserva", base: value("base_semanas_bajo_reserva"), simulado: value("downside_semanas_bajo_reserva") },
    { label: "Primera semana por debajo de la reserva", base: conditional("base_primera_bajo_reserva"), simulado: conditional("downside_primera_bajo_reserva") },
  ];
}
