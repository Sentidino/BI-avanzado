import { hasRole, type Role } from "@/lib/roles";

/**
 * Módulos de la app. Un administrador decide cuáles ve cada rol y, si hace falta, cada usuario.
 * Sin datos de un módulo no se ve ni su menú ni sus cifras, tampoco a través del asistente.
 */
export const MODULES = ["finanzas", "crm", "bi_plus", "simulador"] as const;
export type Module = (typeof MODULES)[number];

/**
 * Módulos que solo se activan usuario a usuario, nunca por rol (decisión S8 del simulador). Se
 * guardan aparte de los módulos propios, así que activar uno no rompe la herencia del rol.
 */
export const USER_ONLY_MODULES = ["simulador"] as const satisfies readonly Module[];
/** Módulos que se configuran por rol o como lista propia del usuario. */
export const ROLE_MODULES = MODULES.filter((module) => !(USER_ONLY_MODULES as readonly Module[]).includes(module));
/**
 * Módulos de toda la empresa que no se pueden limitar a una cartera comercial: quien solo ve su
 * cartera no los tiene, aunque se le activen.
 */
export const SCOPE_BLOCKED_MODULES = ["simulador"] as const satisfies readonly Module[];

/** Módulos con métricas en el catálogo: los únicos que dan cifras al asistente y a las consultas. */
export const DATA_MODULES = ["finanzas", "crm"] as const satisfies readonly Module[];

export const MODULE_LABELS: Record<Module, string> = {
  finanzas: "Finanzas",
  crm: "CRM",
  bi_plus: "Sentidiño BI+",
  simulador: "Simulador de gestión",
};

export const MODULE_DESCRIPTIONS: Record<Module, string> = {
  finanzas: "Resumen, resultados, tesorería, clientes, ventas, compras, informes y previsiones.",
  crm: "Oportunidades, cartera, previsión de contratación y actividad comercial.",
  bi_plus: "Centro de auditoría contable y hallazgos. Las demás áreas se irán añadiendo.",
  simulador: "Presupuestos y previsiones sobre los datos de la empresa: cambia ventas, costes o personal y mira qué pasaría.",
};

/** Sin configurar nada, cada rol ve lo que veía antes de existir los módulos. */
export const DEFAULT_ROLE_MODULES: Record<Exclude<Role, "sentidino_admin">, Module[]> = {
  lector: ["finanzas"],
  // La asesoría trabaja sobre la contabilidad y la fiscalidad.
  asesoria: ["finanzas", "bi_plus"],
  cliente_admin: ["finanzas"],
};

/** Roles cuyos módulos se configuran. Sentidiño lo ve todo para poder dar soporte. */
export const CONFIGURABLE_ROLES = ["lector", "asesoria", "cliente_admin"] as const;
export type ConfigurableRole = (typeof CONFIGURABLE_ROLES)[number];

export function isModule(value: unknown): value is Module {
  return typeof value === "string" && (MODULES as readonly string[]).includes(value);
}

/** Lista guardada de módulos por rol o propios: solo módulos conocidos y configurables, sin repetir y en orden. */
export function parseModules(value: unknown): Module[] | null {
  if (!Array.isArray(value)) return null;
  return ROLE_MODULES.filter((module) => value.includes(module));
}

/** Módulos que se activan solo por usuario, de una lista guardada. Lo demás se ignora. */
export function parseAddonModules(value: unknown): Module[] {
  if (!Array.isArray(value)) return [];
  return USER_ONLY_MODULES.filter((module) => value.includes(module));
}

/**
 * Módulos efectivos: los del usuario si los tiene, si no los de su rol, si no los de por defecto;
 * más los que se le han activado a él solo. Con ámbito de cartera comercial, sin los de toda la
 * empresa que no se pueden limitar.
 */
export function effectiveModules(role: Role, own: unknown, ofRole: unknown, addons: unknown = [], comercial: number | null = null): Module[] {
  if (hasRole(role, "sentidino_admin")) return [...MODULES];
  const base = parseModules(own) ?? parseModules(ofRole) ?? [...DEFAULT_ROLE_MODULES[role as ConfigurableRole]];
  const extra = parseAddonModules(addons);
  const blocked: readonly Module[] = comercial ? SCOPE_BLOCKED_MODULES : [];
  return MODULES.filter((module) => (base.includes(module) || extra.includes(module)) && !blocked.includes(module));
}

/** Módulo al que pertenece una métrica del catálogo, según su categoría. */
export function moduleOfCategory(category: string | undefined): Module {
  return category === "comercial" ? "crm" : "finanzas";
}

export function moduleDenied(module: Module): string {
  return `Tu usuario no tiene acceso a ${MODULE_LABELS[module]}. Pide a un administrador que te lo active en Ajustes > Usuarios.`;
}
