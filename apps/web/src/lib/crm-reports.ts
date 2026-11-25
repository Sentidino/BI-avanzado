import "server-only";

import { z } from "zod";

import { crmAccess } from "@/lib/crm";
import { engineFetch, EngineError } from "@/lib/engine";

/** Informes comerciales: las tablas las calcula el motor; aquí solo se validan. */
const column = z.object({ id: z.string(), label: z.string(), kind: z.enum(["text", "money", "int", "percent", "days", "date", "link"]), vacio: z.string().optional(), oculta: z.boolean().optional() });
const cell = z.union([z.string(), z.number(), z.null(), z.object({ text: z.string(), href: z.string().nullable() })]);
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
  informe: z.enum(["direccion", "cambios", "captacion", "conversion", "contratacion", "referidos", "salud", "decision", "seguimiento", "prioridad", "atencion", "fiabilidad", "cierre", "ganadas", "origen", "velocidad"]),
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
  desde: z.string().optional(),
  hasta: z.string().optional(),
  comercial: z.number().nullable().optional(),
  oportunidad: z.number().optional(),
});
export type CrmReport = z.infer<typeof reportSchema>;
export type ReportId = CrmReport["informe"];

export type ChangesParams = { ventana: "mes" | "trimestre"; semana_a?: string; semana_b?: string };
export type PeriodParams = { desde: string; hasta: string };
export type DecisionParams = { oportunidad: number };
export type ReportParams = ChangesParams | PeriodParams | DecisionParams;

/** Informes de un periodo (3 a 6): `POST /crm/reports/periodo/<informe>`. */
export const PERIOD_REPORTS = ["captacion", "conversion", "contratacion", "referidos", "atencion", "cierre", "ganadas", "origen"] as const;
export type PeriodReportId = (typeof PERIOD_REPORTS)[number];
export const isPeriodReport = (value: string): value is PeriodReportId => (PERIOD_REPORTS as readonly string[]).includes(value);

/**
 * Quién ve cada informe.
 * - Dirección (1), cambios en la previsión (9), contratación con margen (5) y fiabilidad del
 *   forecast (15): comparan personas, enseñan márgenes o juzgan el método; solo la administración.
 * - Captación (3), conversión (4), referidos (6), seguimientos (11), mapa de decisión (12), salud (14),
 *   previsión de cierre, ganadas y perdidas, origen y velocidad: la administración, todo; un comercial
 *   con cartera, solo lo suyo.
 */
const ADMIN_ONLY: ReadonlySet<ReportId> = new Set(["direccion", "cambios", "contratacion", "fiabilidad"]);

export type ReportAccess = { ok: true; comercial: number | null } | { ok: false; message: string };

export async function reportAccess(informe: ReportId): Promise<ReportAccess> {
  const access = await crmAccess();
  if (access.comercial === null && access.detail) return { ok: true, comercial: null };
  if (access.comercial !== null && !ADMIN_ONLY.has(informe)) return { ok: true, comercial: access.comercial };
  return {
    ok: false,
    message: ADMIN_ONLY.has(informe)
      ? "Este informe compara a las personas del equipo, enseña márgenes o evalúa el método de previsión: es para la administración."
      : "Este informe es para la administración y para los comerciales con cartera. Un administrador puede vincular tu usuario a un comercial.",
  };
}

/** Los informes 1 y 9 comparan personas: solo la administración (decisión de Sentidiño). */
export async function canSeeDirectionReports(): Promise<boolean> {
  return (await reportAccess("direccion")).ok;
}

function parse(result: unknown): CrmReport {
  const parsed = reportSchema.safeParse(result);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto el informe con formato inesperado.");
  return parsed.data;
}

export async function getCrmReport(tenantId: string, informe: ReportId, params?: ReportParams): Promise<CrmReport> {
  const access = await reportAccess(informe);
  if (!access.ok) throw new EngineError("restricted", access.message);
  if (informe === "direccion") return parse(await engineFetch("/crm/reports/direccion", { method: "POST", tenantId }));
  if (informe === "cambios") return parse(await engineFetch("/crm/reports/cambios", { method: "POST", tenantId, body: params ?? { ventana: "mes" } }));
  if (informe === "prioridad") return parse(await engineFetch("/crm/reports/prioridad", { method: "POST", tenantId, body: { comercial: access.comercial ?? undefined } }));
  if (informe === "seguimiento") return parse(await engineFetch("/crm/reports/seguimiento", { method: "POST", tenantId, body: { comercial: access.comercial ?? undefined } }));
  if (informe === "fiabilidad") return parse(await engineFetch("/crm/reports/fiabilidad", { method: "POST", tenantId, body: {} }));
  if (informe === "velocidad") return parse(await engineFetch("/crm/reports/velocidad", { method: "POST", tenantId, body: { comercial: access.comercial ?? undefined } }));
  if (informe === "salud") return parse(await engineFetch("/crm/reports/salud", { method: "POST", tenantId, body: { comercial: access.comercial ?? undefined } }));
  if (informe === "decision") {
    if (!params || !("oportunidad" in params)) throw new EngineError("invalid", "Falta la oportunidad del informe.");
    return parse(await engineFetch("/crm/reports/decision", { method: "POST", tenantId, body: { oportunidad: params.oportunidad, comercial: access.comercial ?? undefined } }));
  }
  const period = params && "desde" in params ? params : null;
  if (!period) throw new EngineError("invalid", "Falta el periodo del informe.");
  const body = { desde: period.desde, hasta: period.hasta, comercial: access.comercial ?? undefined };
  return parse(await engineFetch(`/crm/reports/periodo/${informe}`, { method: "POST", tenantId, body }));
}

/** Parámetros en forma canónica: así se encuentra el último comentario de ese mismo informe y
 * ámbito (un comercial no ve la lectura de otro). */
export function paramsKey(report: CrmReport): string {
  if (report.informe === "cambios") return `${report.ventana ?? "mes"}|${report.semana_a ?? ""}|${report.semana_b ?? ""}`;
  if (report.informe === "direccion") return "";
  if (report.informe === "fiabilidad") return report.corte;
  if (report.informe === "decision") return `${report.oportunidad ?? ""}`;
  if (report.informe === "salud" || report.informe === "seguimiento" || report.informe === "prioridad" || report.informe === "velocidad") return `${report.corte}|${report.comercial ?? "todos"}`;
  return `${report.desde ?? ""}|${report.hasta ?? ""}|${report.comercial ?? "todos"}`;
}
