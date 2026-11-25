/**
 * Mapa de decisión de una oportunidad (informe 12): lo que registra el comercial en la app.
 * Validación sin acceso a datos, para probarla.
 */
import { z } from "zod";

export const ROLES = {
  solicita: "Quién lo pidió",
  usa: "Quién va a usarlo",
  evalua: "Quién evalúa la solución",
  aprueba: "Quién autoriza el gasto",
} as const;
export type Role = keyof typeof ROLES;
export const ROLE_IDS = Object.keys(ROLES) as Role[];

export const STATES = { confirmado: "Confirmado", pendiente: "Pendiente", hipotesis: "Hipótesis" } as const;
export type State = keyof typeof STATES;

const state = z.enum(["confirmado", "pendiente", "hipotesis"]);
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value));
const optionalDate = z
  .string()
  .trim()
  .refine((value) => value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value), "Fecha no válida.")
  .transform((value) => (value === "" ? null : value));

const roleSchema = z.object({ persona: optional(160), estado: state, fuente: optional(200), fecha_confirmacion: optionalDate }).strict();

export const dealMapSchema = z
  .object({
    papeles: z.object({ solicita: roleSchema, usa: roleSchema, evalua: roleSchema, aprueba: roleSchema }).strict(),
    necesidad: optional(1000),
    necesidad_estado: state,
    criterio: optional(1000),
    criterio_estado: state,
    compromiso_cliente: optional(500),
    compromiso_cliente_fecha: optionalDate,
    compromiso_propio: optional(500),
    compromiso_propio_fecha: optionalDate,
  })
  .strict();
export type DealMap = z.infer<typeof dealMapSchema>;
export type DealMapInput = z.input<typeof dealMapSchema>;

/** Coherencia: confirmar exige decir quién y de dónde sale; la fecha de confirmación no es futura. */
export function checkDealMap(map: DealMap, today: string): string[] {
  const errors: string[] = [];
  for (const id of ROLE_IDS) {
    const role = map.papeles[id];
    const label = ROLES[id].toLowerCase();
    if (role.estado === "confirmado" && !role.persona) errors.push(`Para confirmar «${label}» hay que indicar la persona.`);
    if (role.estado === "confirmado" && !role.fuente) errors.push(`Para confirmar «${label}» hay que indicar la fuente (quién lo dijo o dónde consta).`);
    if (role.fecha_confirmacion && role.fecha_confirmacion > today) errors.push(`La fecha de confirmación de «${label}» no puede ser futura.`);
  }
  if (map.necesidad_estado === "confirmado" && !map.necesidad) errors.push("Para confirmar la necesidad hay que escribirla.");
  if (map.criterio_estado === "confirmado" && !map.criterio) errors.push("Para confirmar el criterio de adjudicación hay que escribirlo.");
  if (map.compromiso_cliente_fecha && !map.compromiso_cliente) errors.push("Hay fecha de compromiso del cliente pero falta el compromiso.");
  if (map.compromiso_propio_fecha && !map.compromiso_propio) errors.push("Hay fecha de nuestro compromiso pero falta el compromiso.");
  return errors;
}

const EMPTY_ROLE = { persona: "", estado: "pendiente" as State, fuente: "", fecha_confirmacion: "" };

/** Formulario vacío: todo pendiente. */
export function emptyDealMap(): DealMapInput {
  return {
    papeles: { solicita: { ...EMPTY_ROLE }, usa: { ...EMPTY_ROLE }, evalua: { ...EMPTY_ROLE }, aprueba: { ...EMPTY_ROLE } },
    necesidad: "",
    necesidad_estado: "pendiente",
    criterio: "",
    criterio_estado: "pendiente",
    compromiso_cliente: "",
    compromiso_cliente_fecha: "",
    compromiso_propio: "",
    compromiso_propio_fecha: "",
  };
}
