/**
 * Comentario de Claude sobre un informe comercial y sus comprobaciones. Sin acceso a datos.
 *
 * Contrato común del documento de CRM (informes 1–6 y 9–15): título, corte, alcance, resumen,
 * tablas, acciones y limitaciones. Título, corte, alcance y tablas los pone la app con los datos
 * del motor; Claude escribe el resumen, los destacados, las acciones, la decisión y las
 * limitaciones. Antes de enseñarlo se comprueba:
 * - forma y longitudes (resumen de tres frases como mucho);
 * - que cada importe, porcentaje o número de días está en las tablas, con su unidad;
 * - que las evidencias existen y el responsable es un comercial del informe;
 * - que la fecha propuesta es laborable y posterior al corte.
 */
import { z } from "zod";

import { inventedFigures, isWorkday, textsIn } from "@/lib/ai-checks";

const line = (max: number) => z.string().trim().min(1).max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const reportAiSchema = z
  .object({
    resumen: line(700),
    destacados: z.array(z.object({ texto: line(500), evidencias: z.array(line(60)).min(1).max(6) }).strict()).max(3),
    acciones: z
      .array(
        z
          .object({
            accion: line(300),
            responsable_id: z.number().int().positive().nullable(),
            fecha_propuesta: isoDate.nullable(),
            resultado_buscado: line(300),
            evidencias: z.array(line(60)).min(1).max(6),
          })
          .strict(),
      )
      .max(5),
    decision: line(500).nullable(),
    limitaciones: z.array(line(300)).max(6),
  })
  .strict();
export type ReportAi = z.infer<typeof reportAiSchema>;

export const REPORT_FOOTER = "Generado por Claude con las cifras del informe. Las tablas las calcula la app con los datos de Odoo; Claude no las modifica.";

/** Lo que el servidor necesita para comprobar el comentario. */
export type ReportCheckContext = { corte: string; refs: string[]; comerciales: number[]; data: unknown };

/** Frases del resumen: se cuentan los finales de frase. */
const sentences = (text: string) => text.split(/(?<=[.!?…])\s+/).filter((part) => part.trim().length > 0).length;

export function checkReportAi(value: ReportAi, context: ReportCheckContext): string[] {
  const errors: string[] = [];
  if (sentences(value.resumen) > 3) errors.push("El resumen tiene más de tres frases.");
  const invented = inventedFigures(textsIn(value), context.data);
  if (invented.length) errors.push(`Estas cifras no están en las tablas recibidas: ${invented.join(", ")}. Usa solo las cifras de las tablas o quítalas.`);
  const refs = new Set(context.refs);
  const cited = [...value.destacados.flatMap((d) => d.evidencias), ...value.acciones.flatMap((a) => a.evidencias)];
  const unknown = [...new Set(cited.filter((ref) => !refs.has(ref)))];
  if (unknown.length) errors.push(`Referencias de evidencia que no existen: ${unknown.join(", ")}. Usa solo las de «referencias».`);
  const people = new Set(context.comerciales);
  for (const action of value.acciones) {
    if (action.responsable_id !== null && !people.has(action.responsable_id)) errors.push(`El responsable ${action.responsable_id} no es un comercial del informe.`);
    const date = action.fecha_propuesta;
    if (date && date <= context.corte) errors.push(`La fecha propuesta ${date} no es posterior al corte ${context.corte}.`);
    else if (date && !isWorkday(date)) errors.push(`La fecha propuesta ${date} cae en fin de semana.`);
  }
  return errors;
}

/** Referencias citables: cada tabla, cada oportunidad y cada comercial que aparecen. */
export function reportRefs(report: { tablas: { id: string; filas: Record<string, unknown>[] }[]; comerciales: { id: number }[] }): string[] {
  const refs = new Set<string>();
  for (const table of report.tablas) {
    refs.add(`tabla:${table.id}`);
    for (const row of table.filas) if (typeof row.oportunidad_id === "number") refs.add(`oportunidad:${row.oportunidad_id}`);
  }
  for (const person of report.comerciales) refs.add(`comercial:${person.id}`);
  return [...refs];
}
