/**
 * Simulador de gestión (SIM-1): forma de lo que devuelve el motor y textos para el usuario. Sin
 * acceso a datos, para poder probarlo.
 */
import { z } from "zod";

export const SECTORS = ["comercio", "distribucion", "fabricacion", "servicios"] as const;
export type Sector = (typeof SECTORS)[number];

export const SECTOR_LABELS: Record<Sector, string> = {
  comercio: "Comercio",
  distribucion: "Distribución",
  fabricacion: "Fabricación",
  servicios: "Servicios profesionales",
};

export const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"] as const;

/** «enero de 2027». */
export const monthYear = (month: number, year: number): string => `${MONTHS[month - 1] ?? "?"} de ${year}`;

/** «De enero de 2027 a diciembre de 2027 (12 meses)». */
export function periodLabel(year: number, startMonth: number, horizon: number): string {
  const endIndex = startMonth - 1 + horizon - 1;
  const endYear = year + Math.floor(endIndex / 12);
  const endMonth = (endIndex % 12) + 1;
  return `De ${monthYear(startMonth, year)} a ${monthYear(endMonth, endYear)} (${horizon} ${horizon === 1 ? "mes" : "meses"})`;
}

export const settingsSchema = z.object({
  horizonte: z.number().int(),
  mes_inicio: z.number().int().nullable(),
  sector: z.enum(SECTORS).nullable(),
  compartir_por_defecto: z.boolean(),
  ayuda_claude: z.boolean(),
  max_escenarios: z.number().int(),
  actualizado: z.string().nullable(),
  nuevo_plan: z.object({ anio: z.number().int(), mes_inicio: z.number().int() }),
});
export type SimSettings = z.infer<typeof settingsSchema>;

export const ORIGIN_LABELS = { odoo: "A partir de los datos de Odoo", cero: "Desde cero" } as const;
export const STATE_LABELS = { borrador: "Borrador", listo: "Listo", presupuesto: "Aprobado como presupuesto" } as const;

export const planSchema = z.object({
  id: z.number().int(),
  nombre: z.string(),
  empresa: z.object({ id: z.number().int(), nombre: z.string().nullable() }).nullable(),
  anio: z.number().int(),
  mes_inicio: z.number().int(),
  horizonte: z.number().int(),
  origen: z.enum(["odoo", "cero"]),
  estado: z.enum(["borrador", "listo", "presupuesto"]),
  compartido: z.boolean(),
  revision: z.number().int(),
  propietario: z.string().nullable(),
  es_mio: z.boolean(),
  creado: z.string(),
  actualizado: z.string(),
});
export type SimPlan = z.infer<typeof planSchema>;

export const planDetailSchema = planSchema.extend({
  historial: z.array(z.object({ accion: z.string(), cuando: z.string(), quien: z.string().nullable() })),
});
export type SimPlanDetail = z.infer<typeof planDetailSchema>;

export const planListSchema = z.object({ planes: z.array(planSchema) });

export const EVENT_LABELS: Record<string, string> = { creado: "Creado", editado: "Editado", contenido: "Contenido editado en el asistente", contenido_desde_odoo: "Contenido rellenado con los datos de Odoo", escenario_creado: "Escenario guardado", escenario_borrado: "Escenario borrado", aprobado: "Aprobado como presupuesto" };

const trimmed = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : value);
const int = (min: number, max: number, message: string) => z.coerce.number({ message }).int(message).min(min, message).max(max, message);

/** Lo que llega del formulario de un plan nuevo. Los mensajes son para el usuario. */
export const newPlanInput = z
  .object({
    nombre: z.preprocess(trimmed, z.string().min(3, "Pon un nombre de al menos tres letras.").max(120, "El nombre es demasiado largo.")),
    origen: z.enum(["odoo", "cero"], { message: "Elige cómo quieres empezar." }),
    empresa: z.preprocess((value) => (value === "" || value === null || value === undefined ? null : value), z.coerce.number().int().min(0).nullable()),
    anio: int(2000, 2100, "El año no es válido."),
    mes_inicio: int(1, 12, "Elige el mes en que empieza el plan."),
    horizonte: int(1, 36, "El plan puede durar de 1 a 36 meses."),
    compartido: z.boolean(),
  })
  .refine((plan) => plan.origen === "cero" || plan.empresa !== null, { message: "Para partir de los datos de Odoo, elige la empresa.", path: ["empresa"] });
export type NewPlanInput = z.infer<typeof newPlanInput>;

/** Lo que llega del formulario de ajustes. */
export const settingsInput = z.object({
  horizonte: int(1, 36, "El horizonte va de 1 a 36 meses."),
  mes_inicio: z.preprocess((value) => (value === "" || value === null || value === undefined ? null : value), int(1, 12, "Elige un mes válido.").nullable()),
  sector: z.preprocess((value) => (value === "" ? null : value), z.enum(SECTORS).nullable()),
  compartir_por_defecto: z.boolean(),
  ayuda_claude: z.boolean(),
  max_escenarios: int(1, 50, "El máximo de escenarios va de 1 a 50."),
});
export type SettingsInput = z.infer<typeof settingsInput>;
