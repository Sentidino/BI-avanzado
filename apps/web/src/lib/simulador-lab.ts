/**
 * Laboratorio del simulador (SIM-6): forma de lo que devuelve el motor, estado de las palancas y las
 * frases de «¿Qué ha cambiado?». Sin acceso a datos, para poder probarlo.
 *
 * Aquí **no se calcula ninguna cifra de negocio** (regla 3 de CLAUDE.md): las palancas se envían tal
 * cual al motor y todo importe que se enseña viene de su respuesta. Lo único que se hace con los
 * números es darles formato y ordenarlos.
 */
import { z } from "zod";

import { formatEuros, formatMonth } from "@/lib/format";

const money = z.string().regex(/^-?\d+(\.\d+)?$/);

export const labIndicators = z.object({
  ventas_total: money,
  ebitda_total: money,
  resultado_total: money,
  caja_inicial: money,
  caja_final: money,
  caja_minima: z.object({ importe: money, mes: z.string() }),
  meses_en_deficit: z.array(z.string()),
  punto_de_equilibrio: z.object({
    evaluable: z.boolean(),
    motivo: z.string().optional(),
    ventas_mensuales_necesarias: money.optional(),
    ventas_mensuales_medias: money.optional(),
    margen_de_seguridad: money.optional(),
  }),
});

const run = z.object({
  meses: z.array(z.string()),
  pyg: z.object({ ventas: z.array(money), resultado: z.array(money) }),
  caja: z.object({ caja_final: z.array(money) }),
  indicadores: labIndicators,
  alertas: z.array(z.object({ codigo: z.string(), texto: z.string() })),
});

export const labDifferences = z.object({
  ventas: money,
  resultado: money,
  resultado_pct: money.nullable(),
  caja_minima: money,
  caja_final: money,
});

const side = z.object({ resultado: money, caja_minima: money }).nullable();

export const labSchema = z.object({
  etiqueta: z.string(),
  empresa: z.object({ id: z.number().int(), nombre: z.string().nullable() }),
  corte: z.string().nullable(),
  avisos: z.array(z.string()),
  fiable: z.boolean(),
  fuera_del_plan: z.record(z.string(), money),
  plan: z.object({
    anio: z.number().int(),
    mes_inicio: z.number().int(),
    horizonte: z.number().int(),
    ventas: z.array(z.object({ id: z.string(), nombre: z.string(), proveedor: z.string().nullish() })),
    puestos: z.array(z.object({ id: z.string(), nombre: z.string() })),
    dias_cobro: money,
    dias_pago: money,
  }),
  origen: z.record(z.string(), z.string()),
  proveedores_principales: z.array(z.object({ nombre: z.string(), compras: money })),
  base: run,
  escenario: run,
  descomposicion: z.object({
    efectos: z.array(z.object({ palanca: z.string(), etiqueta: z.string(), efecto_resultado: money, efecto_caja_final: money })),
    total: z.object({ resultado: money, caja_final: money }),
  }),
  diferencias: labDifferences,
  sensibilidad: z.object({
    aviso: z.string(),
    filas: z.array(z.object({ palanca: z.string(), etiqueta: z.string(), paso: money, unidad: z.string(), bajo: side, alto: side })),
  }),
});

export type Lab = z.infer<typeof labSchema>;
export type LabRun = Lab["base"];

// ------------------------------------------------------------------------------------ palancas

export type LabEvent =
  | { id: string; tipo: "perdida_ventas"; linea: string | null; pct: number; desde_mes: number }
  | { id: string; tipo: "gasto_unico"; nombre: string; importe: number; mes: number }
  | { id: string; tipo: "capex"; nombre: string; importe: number; mes: number; vida_util_meses: number }
  | { id: string; tipo: "prestamo"; nombre: string; importe: number; mes: number; interes_pct: number; plazo_meses: number }
  | { id: string; tipo: "puesto_nuevo"; nombre: string; personas: number; sueldo: number; mes: number }
  | { id: string; tipo: "baja_puesto"; puesto: string; mes: number };

export type Levers = {
  volumen: number;
  precio: number;
  proveedores: number;
  proveedoresDesde: number;
  personal: number;
  gastos: number;
  /** `null` = el del plan. */
  diasCobro: number | null;
  diasPago: number | null;
  sucesos: LabEvent[];
};

export const NO_LEVERS: Levers = { volumen: 0, precio: 0, proveedores: 0, proveedoresDesde: 1, personal: 0, gastos: 0, diasCobro: null, diasPago: null, sucesos: [] };

export const MAX_EVENTS = 20;

export type LeverGroup = "ventas" | "costes" | "equipo" | "cobros" | "sucesos";

export const GROUPS: { id: LeverGroup; title: string }[] = [
  { id: "ventas", title: "Ventas" },
  { id: "costes", title: "Costes" },
  { id: "equipo", title: "Equipo" },
  { id: "cobros", title: "Cobros y pagos" },
  { id: "sucesos", title: "Sucesos" },
];

/** Cuántas palancas de un grupo están movidas, para el contador junto al título. */
export function movedIn(group: LeverGroup, levers: Levers): number {
  switch (group) {
    case "ventas":
      return Number(levers.volumen !== 0) + Number(levers.precio !== 0);
    case "costes":
      return Number(levers.proveedores !== 0) + Number(levers.gastos !== 0);
    case "equipo":
      return Number(levers.personal !== 0) + levers.sucesos.filter((e) => e.tipo === "puesto_nuevo" || e.tipo === "baja_puesto").length;
    case "cobros":
      return Number(levers.diasCobro !== null) + Number(levers.diasPago !== null);
    case "sucesos":
      return levers.sucesos.filter((e) => e.tipo !== "puesto_nuevo" && e.tipo !== "baja_puesto").length;
  }
}

export const totalMoved = (levers: Levers): number => GROUPS.reduce((sum, group) => sum + movedIn(group.id, levers), 0);

/** Restablece un grupo sin tocar los demás. */
export function resetGroup(group: LeverGroup, levers: Levers): Levers {
  const isTeamEvent = (e: LabEvent) => e.tipo === "puesto_nuevo" || e.tipo === "baja_puesto";
  switch (group) {
    case "ventas":
      return { ...levers, volumen: 0, precio: 0 };
    case "costes":
      return { ...levers, proveedores: 0, proveedoresDesde: 1, gastos: 0 };
    case "equipo":
      return { ...levers, personal: 0, sucesos: levers.sucesos.filter((e) => !isTeamEvent(e)) };
    case "cobros":
      return { ...levers, diasCobro: null, diasPago: null };
    case "sucesos":
      return { ...levers, sucesos: levers.sucesos.filter(isTeamEvent) };
  }
}

const text = (value: number, decimals = 2): string => value.toFixed(decimals);

/** Importes y porcentajes viajan como texto, nunca como número decimal. */
function eventBody(event: LabEvent): Record<string, unknown> {
  switch (event.tipo) {
    case "perdida_ventas":
      return { tipo: event.tipo, nombre: event.linea ? "Pérdida de ventas de una línea" : "Pérdida de ventas", ...(event.linea ? { linea: event.linea } : {}), pct: text(event.pct, 4), desde_mes: event.desde_mes };
    case "gasto_unico":
      return { tipo: event.tipo, nombre: event.nombre.trim() || "Gasto puntual", importe: text(event.importe), mes: event.mes };
    case "capex":
      return { tipo: event.tipo, item: { nombre: event.nombre.trim() || "Inversión", importe: text(event.importe), mes: event.mes, vida_util_meses: event.vida_util_meses } };
    case "prestamo":
      return { tipo: event.tipo, item: { nombre: event.nombre.trim() || "Préstamo", importe: text(event.importe), mes_disposicion: event.mes, tipo_interes_pct: text(event.interes_pct, 4), plazo_meses: event.plazo_meses } };
    case "puesto_nuevo":
      return { tipo: event.tipo, puesto: { id: `nuevo_${event.id}`.slice(0, 40), nombre: event.nombre.trim() || "Puesto nuevo", personas: event.personas, sueldo_bruto_anual: text(event.sueldo), pagas: 12, coste_empresa_pct: "0", desde_mes: event.mes } };
    case "baja_puesto":
      return { tipo: event.tipo, puesto: event.puesto, desde_mes: event.mes };
  }
}

/** Lo que se manda al motor. Solo viaja lo que el usuario ha movido: el resto queda en el plan. */
export function toPalancas(levers: Levers): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (levers.volumen !== 0) body.volumen_pct = text(levers.volumen, 4);
  if (levers.precio !== 0) body.precio_pct = text(levers.precio, 4);
  if (levers.proveedores !== 0) body.proveedores = [{ pct: text(levers.proveedores, 4), desde_mes: levers.proveedoresDesde }];
  if (levers.personal !== 0) body.personal_pct = text(levers.personal, 4);
  if (levers.gastos !== 0) body.gastos_fijos_pct = text(levers.gastos, 4);
  if (levers.diasCobro !== null) body.dias_cobro = text(levers.diasCobro, 1);
  if (levers.diasPago !== null) body.dias_pago = text(levers.diasPago, 1);
  if (levers.sucesos.length > 0) body.sucesos = levers.sucesos.map(eventBody);
  return body;
}

// ------------------------------------------------------------------------------------- lectura

/** «+12.000 €» / «−3.000 €» / «0 €»: con signo explícito, para no depender solo del color. */
export function signedEuros(value: string | number): string {
  const n = Number(value);
  if (n === 0) return formatEuros(0);
  return `${n > 0 ? "+" : ""}${formatEuros(n)}`;
}

export type Direction = "up" | "down" | "same";
export const directionOf = (value: string | number): Direction => (Number(value) > 0 ? "up" : Number(value) < 0 ? "down" : "same");

/**
 * «¿Qué ha cambiado?»: hasta tres frases con las cifras que ha calculado el motor. Sin palancas
 * movidas no hay nada que contar y devuelve una sola frase que lo dice.
 */
export function whatChanged(lab: Lab): string[] {
  const { efectos, total } = lab.descomposicion;
  if (efectos.length === 0) return ["Todavía no has movido ninguna palanca: el escenario es igual que el plan."];
  const sentences: string[] = [];
  const base = lab.base.indicadores.resultado_total;
  const scenario = lab.escenario.indicadores.resultado_total;
  const delta = Number(total.resultado);
  sentences.push(
    delta === 0
      ? `El resultado del periodo se queda en ${formatEuros(scenario)}, igual que el plan.`
      : `El resultado del periodo pasa de ${formatEuros(base)} a ${formatEuros(scenario)}: ${formatEuros(Math.abs(delta))} ${delta > 0 ? "más" : "menos"} que el plan.`,
  );
  const ranked = [...efectos].filter((e) => Number(e.efecto_resultado) !== 0).sort((a, b) => Math.abs(Number(b.efecto_resultado)) - Math.abs(Number(a.efecto_resultado)));
  const best = ranked.find((e) => Number(e.efecto_resultado) > 0);
  const worst = ranked.find((e) => Number(e.efecto_resultado) < 0);
  const parts: string[] = [];
  if (best) parts.push(`«${best.etiqueta}» aporta ${formatEuros(best.efecto_resultado)}`);
  if (worst) parts.push(`«${worst.etiqueta}» resta ${formatEuros(Math.abs(Number(worst.efecto_resultado)))}`);
  if (parts.length > 0) sentences.push(`${parts.join(" y ")}.`);
  const cash = lab.escenario.indicadores;
  if (cash.meses_en_deficit.length > 0) {
    sentences.push(`La caja queda en negativo desde ${formatMonth(cash.meses_en_deficit[0] as string)} y llega a ${formatEuros(cash.caja_minima.importe)} en ${formatMonth(cash.caja_minima.mes)}.`);
  } else {
    sentences.push(`La caja no baja de ${formatEuros(cash.caja_minima.importe)} (${formatMonth(cash.caja_minima.mes)}); no hay meses en déficit.`);
  }
  return sentences;
}
