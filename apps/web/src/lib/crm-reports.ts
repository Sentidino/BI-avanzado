import "server-only";

import { z } from "zod";

import { crmAccess } from "@/lib/crm";
import { engineFetch, EngineError } from "@/lib/engine";

/** Informes comerciales: las tablas las calcula el motor; aquí solo se validan. */
const column = z.object({ id: z.string(), label: z.string(), kind: z.enum(["text", "money", "int", "percent", "days", "date", "link"]), vacio: z.string().optional() });
const cell = z.union([z.string(), z.number(), z.null()]);
const tableSchema = z.object({
  id: z.string(),
  titulo: z.string(),
  descripcion: z.string().optional(),
  columnas: z.array(column),
  filas: z.array(z.record(z.string(), cell)),
  pie: z.record(z.string(), cell).optional(),
});
export type ReportTable = z.infer<typeof tableSchema>;

const reportSchema = z.object({
  informe: z.enum(["direccion", "cambios"]),
  titulo: z.string(),
  pregunta: z.string(),
  corte: z.string(),
  alcance: z.string(),
  tablas: z.array(tableSchema),
  comerciales: z.array(z.object({ id: z.number(), nombre: z.string() })),
  limitaciones: z.array(z.string()),
  evaluable: z.boolean().optional(),
  semanas: z.array(z.string()).optional(),
  semana_a: z.string().nullable().optional(),
  semana_b: z.string().nullable().optional(),
  ventana: z.enum(["mes", "trimestre"]).optional(),
  desplazadas_repetidamente: z.array(z.number()).optional(),
});
export type CrmReport = z.infer<typeof reportSchema>;
export type ReportId = CrmReport["informe"];

export type ChangesParams = { ventana: "mes" | "trimestre"; semana_a?: string; semana_b?: string };

const RESTRICTED = "Los informes de dirección comercial son para la administración: comparan a las personas del equipo.";

/** Los informes 1 y 9 comparan personas: solo la administración (decisión de Sentidiño). */
export async function canSeeDirectionReports(): Promise<boolean> {
  const access = await crmAccess();
  return access.detail && access.comercial === null;
}

function parse(result: unknown): CrmReport {
  const parsed = reportSchema.safeParse(result);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto el informe con formato inesperado.");
  return parsed.data;
}

export async function getCrmReport(tenantId: string, informe: ReportId, params?: ChangesParams): Promise<CrmReport> {
  if (!(await canSeeDirectionReports())) throw new EngineError("restricted", RESTRICTED);
  if (informe === "direccion") return parse(await engineFetch("/crm/reports/direccion", { method: "POST", tenantId }));
  return parse(await engineFetch("/crm/reports/cambios", { method: "POST", tenantId, body: params ?? { ventana: "mes" } }));
}

/** Parámetros en forma canónica: así se encuentra el último comentario de ese mismo informe. */
export function paramsKey(report: CrmReport): string {
  return report.informe === "cambios" ? `${report.ventana ?? "mes"}|${report.semana_a ?? ""}|${report.semana_b ?? ""}` : "";
}
