/**
 * Textos de «Acción de hoy». Salen de reglas fijas con las cifras del motor, sin pasar por Claude:
 * por qué hoy, qué hacer y qué resultado registrar. Sin acceso a datos, para poder probarlos.
 */
import { formatDate, formatEuros, formatPercent } from "@/lib/format";

export type SignalLike = { regla: string; evidencia: Record<string, unknown> };
export type OpportunityLike = {
  nombre: string | null;
  etapa: string | null;
  importe: string | null;
  tiene_correo: boolean;
  tiene_telefono: boolean;
} | null;

export type AlertText = { titulo: string; porQue: string; accion: string; resultado: string };

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number => (typeof value === "number" ? value : Number(value ?? 0));
const days = (n: number): string => (n === 1 ? "1 día" : `${n} días`);
const date = (value: unknown): string => (typeof value === "string" && value ? formatDate(value) : "sin fecha");
const money = (value: unknown): string => (typeof value === "string" && value ? formatEuros(value) : "No evaluable");

/** El canal más directo con los datos de contacto que constan, sin inventar ninguno. */
export function contactStep(opportunity: OpportunityLike): string {
  if (opportunity?.tiene_telefono) return "Llama";
  if (opportunity?.tiene_correo) return "No consta teléfono: escribe un correo breve para pedir una llamada y";
  return "No constan teléfono ni correo: localiza un canal de contacto en Odoo y";
}

export function alertText(signal: SignalLike, opportunity: OpportunityLike): AlertText {
  const e = signal.evidencia;
  const contact = contactStep(opportunity);
  switch (signal.regla) {
    case "vencida": {
      const task = str(e.resumen) || str(e.tipo) || "tarea";
      return {
        titulo: `Recupera «${task}»`,
        porQue: `La tarea «${task}» venció el ${date(e.fecha_limite)}, hace ${days(num(e.dias_vencida))}, y sigue pendiente.`,
        accion: `${contact === "Llama" ? "Llama para" : `${contact}`} cumplir el compromiso o acordar una fecha nueva.`,
        resultado: "Compromiso cumplido o fecha nueva acordada con el cliente, registrada en Odoo.",
      };
    }
    case "cierre_proximo": {
      const blocked = e.sin_proximo_paso ? "sin ningún próximo paso registrado" : `con ${num(e.vencidas)} tarea(s) vencida(s)`;
      return {
        titulo: "Cierre próximo sin camino claro",
        porQue: `El cierre está previsto el ${date(e.fecha_prevista)} (en ${days(num(e.dias_para_cierre))}), ${blocked}.`,
        accion: "Verifica con el comprador su calendario de decisión. Si la fecha no se sostiene, corrígela en Odoo.",
        resultado: "Fecha de decisión confirmada por el cliente o previsión corregida.",
      };
    }
    case "parada":
      return {
        titulo: "Oportunidad parada",
        porQue: `Lleva ${days(num(e.dias_sin_avance))} sin cambiar de etapa${str(e.etapa) ? ` («${str(e.etapa)}»)` : ""}; el umbral es de ${days(num(e.umbral_dias))}.`,
        accion: "Acuerda un siguiente paso concreto con el cliente o revisa si sigue cualificada.",
        resultado: "Próximo paso con fecha o cambio de etapa en Odoo.",
      };
    case "propuesta":
      return {
        titulo: "Propuesta sin respuesta",
        porQue: `El presupuesto ${str(e.presupuesto)} es del ${date(e.fecha_presupuesto)}, hace ${days(num(e.dias))}, y no hay respuesta ni cita acordada.`,
        accion: "Pregunta qué criterio o aprobación queda pendiente y acuerda una fecha de revisión.",
        resultado: "Fecha de decisión o de revisión acordada con el cliente.",
      };
    case "probabilidad_alta":
      return {
        titulo: "Probabilidad alta sin evidencia",
        porQue: `Tiene un ${formatPercent(str(e.probabilidad) || "0")} de probabilidad en «${str(e.etapa) || "sin etapa"}», una de las primeras etapas del embudo.`,
        accion: "Pide la evidencia que la sostenga: quién decide, qué alcance y con qué calendario.",
        resultado: "Probabilidad revisada en Odoo con lo que confirme el comprador.",
      };
    case "fecha_vencida":
      return {
        titulo: "Fecha de cierre pasada",
        porQue: `La fecha prevista de cierre (${date(e.fecha_prevista)}) pasó hace ${days(num(e.dias))}. No se traslada sola al mes actual.`,
        accion: "Confirma con el cliente la fecha nueva o márcala como perdida si ya no sigue.",
        resultado: "Fecha prevista actualizada en Odoo.",
      };
    case "sin_paso":
      return {
        titulo: "Sin próximo paso",
        porQue: "No tiene ninguna tarea pendiente en Odoo.",
        accion: "Programa en Odoo el próximo contacto con su fecha.",
        resultado: "Una actividad con fecha registrada en Odoo.",
      };
    case "sin_fecha":
      return {
        titulo: "Importe sin fecha de cierre",
        porQue: `Tiene ${money(e.importe)} sin fecha prevista de cierre: queda fuera de la previsión a 90 y 180 días.`,
        accion: "Pregunta qué decisión interna del cliente fija el calendario.",
        resultado: "Fecha prevista registrada en Odoo, o sin fecha si el cliente no la concreta.",
      };
    case "cobertura": {
      const who = str(e.comercial) ? ` de ${str(e.comercial)}` : " de la empresa";
      return {
        titulo: `Previsión del mes${who} por debajo del objetivo`,
        porQue: `Previsión de ${money(e.prevision)} (contratado ${money(e.contratado)} y cartera ponderada ${money(e.ponderado)}) frente a un objetivo de ${money(e.objetivo)}: cobertura del ${formatPercent(num(e.cobertura) * 100)}. Faltan ${money(e.deficit)}.`,
        accion: "Revisa qué oportunidades con cierre este mes pueden madurar antes. Lo que no se cubra así requiere captación para los meses siguientes.",
        resultado: "Oportunidades del mes con siguiente paso acordado y, si falta, plan de captación.",
      };
    }
    default:
      return { titulo: "Aviso", porQue: "", accion: "", resultado: "" };
  }
}

export const DISCARD_REASONS = [
  "No aplica a esta oportunidad",
  "Ya gestionado fuera de Odoo",
  "Los datos de Odoo no son correctos",
  "Otro motivo",
] as const;

/** Fechas para posponer, desde hoy en Madrid (AAAA-MM-DD). */
export function postponeDate(option: string, today: string): string | null {
  const base = new Date(`${today}T12:00:00Z`);
  const add = (n: number) => {
    const d = new Date(base);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  if (option === "manana") return add(1);
  if (option === "semana") return add(7);
  if (option === "lunes") {
    const weekday = base.getUTCDay(); // 0 domingo … 6 sábado
    return add(((8 - weekday) % 7) || 7);
  }
  return null;
}
