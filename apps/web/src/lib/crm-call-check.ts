/**
 * Comprobaciones del guion de llamada que devuelve Claude. Sin acceso a datos, para probarlo.
 *
 * Claude redacta; las cifras son de la app. Antes de enseñar un guion se comprueba que:
 * - tiene la forma pedida y textos de longitud razonable;
 * - cada importe, porcentaje o número de días que escribe está en los datos que se le enviaron;
 * - las referencias de evidencia existen en la ficha;
 * - la fecha propuesta no es pasada ni cae en fin de semana;
 * - si falta teléfono, propone cómo concertar la llamada por otro canal.
 */
import { z } from "zod";

const line = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const RESULTS = ["primera_reunion", "validacion_alcance", "acceso_decisor", "revision_propuesta", "decision_compra"] as const;

export const RESULT_LABELS: Record<(typeof RESULTS)[number], string> = {
  primera_reunion: "Primera reunión",
  validacion_alcance: "Validar el alcance",
  acceso_decisor: "Llegar a quien decide",
  revision_propuesta: "Revisar la propuesta",
  decision_compra: "Decisión de compra",
};

/** Pie obligatorio del guion (prompt 8). */
export const PREP_FOOTER = "Generado por Claude con los datos disponibles. Registra el resultado de la llamada en Odoo. La app solo consulta el CRM.";

export const prepSchema = z
  .object({
    resultado_principal: z.enum(RESULTS),
    objetivo: line(600),
    lectura_de_claude: line(1200),
    antes_de_marcar: z.array(line(500)).max(5),
    canal_previo: line(800).nullable(),
    apertura_literal: line(600),
    preguntas: z.array(z.object({ momento: line(80), pregunta: line(400) }).strict()).min(1).max(4),
    objeciones_posibles: z.array(z.object({ si_dice: line(300), respuesta: line(500) }).strict()).max(2),
    cierre_literal: line(500),
    siguiente_paso: z.object({ propuesta: line(500), fecha_propuesta: isoDate.nullable() }).strict(),
    alternativa_sin_avance: line(500),
    registrar_despues: z.array(line(300)).min(1).max(6),
    revisar_forecast: line(400).nullable(),
    riesgos: z.array(z.object({ senal: line(300), interpretacion: line(300), pregunta: line(300) }).strict()).max(3),
    evidencias: z.array(line(40)).max(25),
    limitaciones: z.array(line(300)).max(6),
  })
  .strict();
export type CallPrep = z.infer<typeof prepSchema>;

/** Lo mínimo de la ficha que necesitan las comprobaciones. */
export type CheckContext = {
  corte: string;
  canales: { telefono: boolean };
  refs: string[];
  /** Todo el JSON enviado a Claude: de ahí salen las cifras permitidas. */
  data: unknown;
};

/** Cifras con unidad: «520.000 €», «70,59 %», «13 días». Formato es-ES y también con punto decimal. */
const FIGURE = /(\d{1,3}(?:\.\d{3})+|\d+)(?:[,.](\d+))?\s*(€|euros?\b|%|por ciento\b|días?\b)/giu;

export type Unit = "euros" | "porcentaje" | "dias";
export type Figure = { text: string; value: number; decimals: number; unit: Unit };

const unitOf = (symbol: string): Unit => (symbol === "€" || symbol.toLowerCase().startsWith("euro") ? "euros" : symbol.startsWith("d") ? "dias" : "porcentaje");

export function figuresIn(text: string): Figure[] {
  const found: Figure[] = [];
  for (const match of text.matchAll(FIGURE)) {
    const whole = match[1]!.replaceAll(".", "");
    const fraction = match[2] ?? "";
    // «1.234» con unidad es un millar; «12.5 %» es un decimal (pocos dígitos tras el punto).
    found.push({ text: match[0], value: Number(fraction ? `${whole}.${fraction}` : whole), decimals: fraction.length, unit: unitOf(match[3]!) });
  }
  return found;
}

/** Qué campos de los datos dan cifras de cada unidad. Una cifra solo vale si está en un campo de su
 * misma unidad: los 10 días en etapa no justifican un «10 %». */
const FIELDS: Record<Unit, RegExp> = {
  euros: /importe|objetivo|contratado|ponderado|prevision|deficit|saldo/,
  porcentaje: /probabilidad|^oportunidad$|automatica|^tasa$|cobertura|cumplimiento|^umbral$/,
  dias: /dias|^days$/,
};

export type Allowed = Record<Unit, number[]>;

/** Cifras presentes en los datos, por unidad. Los tantos por uno («0.7059») cuentan también como
 * porcentaje («70,59 %»). */
export function allowedNumbers(data: unknown): Allowed {
  const pools: Record<Unit, Set<number>> = { euros: new Set(), porcentaje: new Set(), dias: new Set() };
  const visit = (node: unknown, key = "") => {
    const value = typeof node === "number" ? node : typeof node === "string" && /^-?\d+(\.\d+)?$/.test(node) ? Number(node) : null;
    if (value !== null && Number.isFinite(value)) {
      for (const unit of Object.keys(FIELDS) as Unit[]) {
        if (!FIELDS[unit].test(key)) continue;
        pools[unit].add(value);
        if (unit === "porcentaje" && Math.abs(value) <= 1) pools[unit].add(value * 100);
      }
    } else if (Array.isArray(node)) node.forEach((item) => visit(item, key));
    else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) visit(v, k);
  };
  visit(data);
  return { euros: [...pools.euros], porcentaje: [...pools.porcentaje], dias: [...pools.dias] };
}

const roundTo = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;

/** Una cifra vale si es un dato de su unidad, igual o redondeado a los decimales que se escriben. */
export function figureAllowed(figure: Figure, allowed: Allowed): boolean {
  return allowed[figure.unit].some((value) => Math.abs(roundTo(value, figure.decimals) - figure.value) < 1e-9);
}

function texts(prep: CallPrep): string[] {
  const out: string[] = [];
  const visit = (node: unknown) => {
    if (typeof node === "string") out.push(node);
    else if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === "object") Object.values(node).forEach(visit);
  };
  visit(prep);
  return out;
}

const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();

/** Errores del guion, en frases que se le devuelven a Claude para que lo corrija. Vacío si vale. */
export function checkPrep(prep: CallPrep, context: CheckContext): string[] {
  const errors: string[] = [];
  const allowed = allowedNumbers(context.data);
  const invented = new Set<string>();
  for (const text of texts(prep)) {
    for (const figure of figuresIn(text)) if (!figureAllowed(figure, allowed)) invented.add(figure.text.trim());
  }
  if (invented.size) {
    errors.push(`Estas cifras no están en los datos recibidos: ${[...invented].join(", ")}. Usa solo las cifras de los datos o quítalas.`);
  }
  const refs = new Set(context.refs);
  const unknown = prep.evidencias.filter((ref) => !refs.has(ref));
  if (unknown.length) errors.push(`Referencias de evidencia que no existen: ${unknown.join(", ")}. Usa solo: ${[...refs].join(", ")}.`);
  const date = prep.siguiente_paso.fecha_propuesta;
  if (date) {
    if (date <= context.corte) errors.push(`La fecha propuesta ${date} no es posterior a la fecha de corte ${context.corte}.`);
    else if ([0, 6].includes(weekday(date))) errors.push(`La fecha propuesta ${date} cae en fin de semana. Propón un día laborable.`);
  }
  if (!context.canales.telefono && !prep.canal_previo) {
    errors.push("No consta teléfono: rellena canal_previo con un mensaje breve para concertar la llamada por correo.");
  }
  return errors;
}

/** Referencias que Claude puede citar como evidencia. */
export function evidenceRefs(context: {
  actividad: { realizadas: { id: number }[]; pendientes: { id: number }[]; vencidas: { id: number }[] };
  ficha: { presupuestos: { id: number }[] };
  candidatos: { id: number }[];
}): string[] {
  return [
    "ficha",
    "cliente",
    "historico",
    ...[...context.actividad.vencidas, ...context.actividad.pendientes, ...context.actividad.realizadas].map((a) => `actividad:${a.id}`),
    ...context.ficha.presupuestos.map((q) => `presupuesto:${q.id}`),
    ...context.candidatos.map((c) => `aviso:${c.id}`),
  ];
}
