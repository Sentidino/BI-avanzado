import "server-only";

import { queryMetrics } from "@/lib/metrics";
import { presetRange } from "@/lib/periods";

import { EVAL_QUESTIONS, type EvalQuestion, type PeriodKey } from "./eval-questions";
import { extractNumbers, isSupported } from "./numbers";
import { anthropicCall, runAssistant, type RunSummary } from "./run";
import { catalogText } from "./tools";
import { conversationTokenLimit } from "./usage";

export type EvalResult = {
  id: number;
  pregunta: string;
  /** Cifra esperada, calculada ahora por el motor. Null: no hay dato o no aplica. */
  esperado: string | null;
  nombreEsperado: string | null;
  respuesta: string;
  cifra: boolean;
  metrica: boolean;
  periodo: boolean;
  /** Ninguna cifra sin respaldo en la respuesta final. */
  verificada: boolean;
  correcta: boolean;
  costeUsd: number | null;
  tokens: number;
  herramientas: number;
  error: string | null;
};

type Range = { desde: string; hasta: string };

export function evalPeriod(key: PeriodKey, today: string): Range {
  const year = Number(today.slice(0, 4));
  switch (key) {
    case "anio":
    case "libre":
      return presetRange("anio", today);
    case "anio_anterior":
      return { desde: `${year - 1}-01-01`, hasta: `${year - 1}-12-31` };
    case "trimestre":
      return presetRange("trimestre", today);
    case "12m":
      return presetRange("12m", today);
    case "mes_anterior": {
      const month = Number(today.slice(5, 7));
      const previous = month === 1 ? `${year - 1}-12-15` : `${year}-${String(month - 1).padStart(2, "0")}-15`;
      return presetRange("mes", previous);
    }
  }
}

/** Dos periodos valen igual si empiezan el mismo día y terminan el mismo, o ambos de hoy en adelante. */
export function samePeriod(used: Range | undefined, expected: Range, today: string): boolean {
  if (!used) return false;
  if (used.desde !== expected.desde) return false;
  return used.hasta === expected.hasta || (used.hasta >= today && expected.hasta >= today);
}

async function expectedFor(tenantId: string, question: EvalQuestion, today: string): Promise<{ valor: string | null; nombre: string | null }> {
  if (question.cifra === "ninguna") return { valor: null, nombre: null };
  const metric = question.metricas[0] as string;
  const result = await queryMetrics(tenantId, {
    metricas: [metric],
    periodo: evalPeriod(question.periodo, today),
    ...(question.dimension ? { dimensiones: [question.dimension], orden: { por: metric, sentido: "desc" as const }, limite: 50 } : {}),
    ...(question.comparacion ? { comparacion: question.comparacion } : {}),
    ...(question.granularidad ? { granularidad: question.granularidad } : {}),
  });
  const rows = result.filas;
  if (question.cifra === "total") return { valor: rows[0]?.valores[metric] ?? null, nombre: null };
  if (question.cifra === "variacion") return { valor: rows[0]?.variacion?.[metric]?.absoluta ?? null, nombre: null };
  if (question.cifra === "mes_mayor") {
    const best = [...rows].sort((a, b) => Number(b.valores[metric] ?? 0) - Number(a.valores[metric] ?? 0))[0];
    return { valor: best?.valores[metric] ?? null, nombre: null };
  }
  const dimension = question.dimension as string;
  if (question.cifra === "mayor") {
    const top = rows[0];
    return { valor: top?.valores[metric] ?? null, nombre: top?.dimensiones[dimension]?.nombre ?? null };
  }
  const bucket = rows.find((row) => String(row.dimensiones[dimension]?.id) === (question.cifra as { tramo: string }).tramo);
  return { valor: bucket?.valores[metric] ?? null, nombre: null };
}

const isZero = (value: string | null) => value === null || Number(value) === 0;

/** Ejecuta una pregunta de la batería contra Claude y la puntúa. */
export async function runEvalQuestion(tenantId: string, id: number, today: string): Promise<EvalResult> {
  const question = EVAL_QUESTIONS.find((item) => item.id === id);
  if (!question) throw new Error(`No existe la pregunta ${id}.`);
  const base = { id, pregunta: question.pregunta };
  try {
    const expected = await expectedFor(tenantId, question, today);
    const model = anthropicCall(await catalogText(tenantId));
    const run = runAssistant({
      tenantId,
      question: question.pregunta,
      history: [],
      context: { pagina: "Preguntar" },
      today,
      model: model.model,
      call: model.call,
      tokenLimit: conversationTokenLimit(),
    });
    let next = await run.next();
    while (!next.done) next = await run.next();
    const summary: RunSummary = next.value;

    const queries = summary.calls.filter((call) => call.name === "consultar").map((call) => call.input as { metricas?: string[]; periodo?: Range });
    const verified = summary.outcome === "ok";
    let cifra: boolean;
    let metrica: boolean;
    let periodo: boolean;
    if (question.cifra === "ninguna") {
      // Debe decir que no puede: sin cifras de negocio en la respuesta.
      cifra = verified && extractNumbers(summary.answer).filter((n) => n.unit !== "otro" || Math.abs(n.value) > 12).length === 0;
      metrica = true;
      periodo = true;
    } else {
      const matching = queries.filter((call) => call.metricas?.some((metric) => question.metricas.includes(metric)));
      // Lo pendiente de cobro o de pago también se puede responder leyendo las facturas abiertas.
      const fromInvoices = summary.calls.some((call) => {
        const input = call.input as { tipo?: string; pendientes?: boolean };
        return (
          call.name === "detalle" &&
          input.pendientes === true &&
          ((question.metricas.includes("pendiente_cobro") && input.tipo === "facturas_venta") ||
            (question.metricas.includes("pendiente_pago") && input.tipo === "facturas_compra"))
        );
      });
      metrica = matching.length > 0 || fromInvoices;
      periodo = question.periodo === "libre" || matching.some((call) => samePeriod(call.periodo, evalPeriod(question.periodo, today), today));
      if (isZero(expected.valor)) {
        // Sin dato en el motor: lo correcto es decirlo, no dar una cifra.
        cifra = verified;
      } else {
        const numbers = extractNumbers(summary.answer);
        cifra = verified && numbers.some((number) => isSupported(number, [Number(expected.valor)]));
        if (cifra && expected.nombre) cifra = summary.answer.toLowerCase().includes(expected.nombre.toLowerCase());
      }
    }
    return {
      ...base,
      esperado: expected.valor,
      nombreEsperado: expected.nombre,
      respuesta: summary.answer.slice(0, 600),
      cifra,
      metrica,
      periodo,
      verificada: verified,
      correcta: cifra && metrica && periodo,
      costeUsd: summary.costUsd,
      tokens: summary.usage.input + summary.usage.output + summary.usage.cacheRead + summary.usage.cacheWrite,
      herramientas: summary.toolCalls,
      error: null,
    };
  } catch (error) {
    return {
      ...base,
      esperado: null,
      nombreEsperado: null,
      respuesta: "",
      cifra: false,
      metrica: false,
      periodo: false,
      verificada: false,
      correcta: false,
      costeUsd: null,
      tokens: 0,
      herramientas: 0,
      error: error instanceof Error ? error.message.slice(0, 200) : "Error desconocido",
    };
  }
}
