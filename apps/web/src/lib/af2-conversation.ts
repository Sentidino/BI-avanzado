/**
 * Respuestas de la conversación de un análisis de «Análisis financiero II» (AF2-06). Sin acceso a
 * datos ni a Claude: todo sale del paquete de resultados y de la explicación ya guardada. Lo que el
 * paquete no trae se dice que no está, nunca se calcula aquí.
 */
import { formatFact, formatValue, NATURE_LABELS, PENDING } from "@/lib/af2-format";
import type { Af2Package, Af2Series } from "@/lib/af2-package";
import { chartSeries, keyFacts, mainChart } from "@/lib/af2-package";
import type { Explanation } from "@/lib/af2-explanation";
import { shown } from "@/lib/af2-explanation";
import { formatDate } from "@/lib/format";

export type Action = "explain" | "calc" | "scenario";

export const ACTION_LABELS: Record<Action, string> = {
  explain: "Explícame el cambio",
  calc: "Enséñame el cálculo",
  scenario: "Probar otro escenario",
};

/** Una aclaración que pide el dato que falta, con sus opciones (y «No lo sé», que siempre está). */
export type Clarification = {
  pregunta: string;
  porQue: string;
  desbloquea: string;
  opciones: { etiqueta: string; tipo: "opcion" | "importe" | "fecha" }[];
};

export type ChatMessage = {
  id: number;
  role: "assistant" | "user";
  text: string;
  /** Cifras o datos que acompañan al texto, en filas rotuladas. */
  rows?: { label: string; value: string }[];
  /** Si la respuesta pide un dato que falta: la pregunta concreta y sus opciones. */
  clarification?: Clarification;
};

/** «12.345,50» o «12345.5» → «12345.50»; null si no es un importe. Solo para escribirlo en la interfaz. */
export function parseAmount(input: string): string | null {
  const trimmed = input.trim().replace(/\s/g, "");
  let normalized: string;
  if (/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(trimmed)) normalized = trimmed.replace(/\./g, "").replace(",", ".");
  else if (/^\d+(\.\d{1,2})?$/.test(trimmed)) normalized = trimmed;
  else return null;
  const [whole, decimals = ""] = normalized.split(".");
  if (Number(whole) > 99_999_999_999_999) return null;
  return `${whole}.${(decimals + "00").slice(0, 2)}`;
}

/** Lo que se dice cuando la persona registra una declaración desde la conversación. */
export function statementAck(texto: string, id: number): ChatMessage {
  return {
    id,
    role: "assistant",
    text: `Lo registro como declaración de esta conversación: «${texto}». Afecta solo a esta conversación. No cambia las cifras del análisis, que vienen de Odoo; su efecto se verá en una simulación en copia (AF2-08).`,
  };
}

/** La semana seleccionada: su índice en la serie base y lo que dice el paquete de ella. */
export type WeekSelection = { index: number; label: string; date: string };

const SCENARIO_NOTE = "El escenario adverso necesita un conjunto de supuestos guardado y aplicado a este análisis. Ese paso llega con el simulador (AF2-08). De momento solo se ve el escenario base.";

const CALC_NOTE =
  "La caja antes de financiación de cada semana es la caja utilizable, más los cobros y menos los pagos previstos hasta esa semana, sin usar ninguna línea de crédito. El colchón sobre la reserva es esa caja, más la línea disponible, menos la reserva operativa. La reserva y la línea de cada semana no vienen en el paquete por separado: el colchón ya las descuenta.";

/** Serie base de caja y colchón del paquete, si las trae. */
function baseSeries(pkg: Af2Package): { cash?: Af2Series; headroom?: Af2Series } {
  const chart = mainChart(pkg);
  const series = chart ? chartSeries(pkg, chart) : [];
  return {
    cash: pkg.series.find((item) => item.id === "caja_base"),
    headroom: series.find((item) => item.id === "holgura_base") ?? pkg.series.find((item) => item.id === "holgura_base"),
  };
}

/** Las semanas de la serie base, en orden, para elegirlas. */
export function weeks(pkg: Af2Package): WeekSelection[] {
  const { headroom, cash } = baseSeries(pkg);
  const source = headroom ?? cash;
  return (source?.puntos ?? []).map((point, index) => ({ index, label: point.etiqueta ?? `Semana ${index + 1}`, date: point.x }));
}

/** Mensaje de apertura: qué dice el análisis y cómo se puede preguntar hoy. */
export function openingMessage(pkg: Af2Package, explanation: Explanation | null, id: number): ChatMessage {
  const answer = explanation ? shown(explanation, "answer")[0] : undefined;
  const text = answer
    ? `${answer.texto} Puedo explicarte el cambio, enseñarte el cálculo o probar otro escenario.`
    : "Este análisis todavía no tiene explicación. Puedo enseñarte el cálculo o probar otro escenario; la explicación la pides con «Explicar con IA».";
  return { id, role: "assistant", text: `Corte del ${formatDate(pkg.corte)} · ${pkg.perimetro.empresa}. ${text}` };
}

/** «Explícame el cambio»: la explicación verificada, o la indicación de cómo conseguirla. */
export function explainAnswer(pkg: Af2Package, explanation: Explanation | null, id: number): ChatMessage {
  if (!explanation) {
    return { id, role: "assistant", text: "Todavía no hay una explicación para estos datos. Pídela con «Explicar con IA», debajo de la gráfica: Claude redacta y el servidor comprueba cada cifra antes de guardarla." };
  }
  const answer = shown(explanation, "answer")[0]?.texto ?? "La explicación guardada no tiene una respuesta que haya pasado la revisión.";
  const facts = shown(explanation, "fact").map((item) => item.texto);
  const note = explanation.fuente === "ia" ? "Explicación verificada cifra a cifra." : "Texto de plantilla, sin IA.";
  return { id, role: "assistant", text: `${answer} ${note}`, rows: facts.map((text, index) => ({ label: `Dato ${index + 1}`, value: text })) };
}

/**
 * «Enséñame el cálculo». Sin semana, el resumen de cifras con su naturaleza y sus fuentes. Con una
 * semana, sus valores de la serie base; un valor que el paquete no trae se dice pendiente.
 */
export function calcAnswer(pkg: Af2Package, week: WeekSelection | null, id: number): ChatMessage {
  if (week) {
    const { cash, headroom } = baseSeries(pkg);
    const cashValue = cash?.puntos[week.index]?.valor ?? null;
    const headroomValue = headroom?.puntos[week.index]?.valor ?? null;
    const unit = cash?.unidad ?? "moneda";
    return {
      id,
      role: "assistant",
      text: `${week.label}, hasta el ${formatDate(week.date)}. ${CALC_NOTE}`,
      rows: [
        { label: "Caja antes de financiación", value: formatValue(cashValue, unit) },
        { label: "Colchón sobre la reserva", value: formatValue(headroomValue, headroom?.unidad ?? unit) },
      ],
    };
  }
  const facts = keyFacts(pkg);
  const extra = pkg.hechos.filter((item) => !facts.some((entry) => entry.fact.id === item.id));
  const rows = [...facts.map(({ fact }) => fact), ...extra.filter((item) => item.id === "linea_disponible" || item.id === "reserva")]
    .map((item) => ({ label: item.etiqueta, value: `${formatFact(item)} · ${NATURE_LABELS[item.naturaleza]}` }));
  const sources = pkg.evidencias.map((item) => item.etiqueta).join("; ");
  return {
    id,
    role: "assistant",
    text: `${CALC_NOTE} Fuentes: ${sources || "las que indica el análisis"}.`,
    rows,
  };
}

/** «Probar otro escenario»: hoy solo se ve el base, y se dice por qué. */
export function scenarioAnswer(id: number): ChatMessage {
  return { id, role: "assistant", text: SCENARIO_NOTE };
}

/** Un valor de la serie base de una semana (caja o colchón), o «Pendiente» si el paquete no lo trae. */
export function weekValue(pkg: Af2Package, index: number, series: "caja_base" | "holgura_base" = "holgura_base"): string {
  const { cash, headroom } = baseSeries(pkg);
  const source = series === "caja_base" ? cash : headroom;
  const value = source?.puntos[index]?.valor ?? null;
  return value === null ? PENDING : formatValue(value, source?.unidad ?? "moneda");
}
