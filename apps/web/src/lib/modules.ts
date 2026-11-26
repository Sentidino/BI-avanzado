import { hasRole, type Role } from "@/lib/roles";

/**
 * Módulos de la app. Un administrador decide cuáles ve cada rol y, si hace falta, cada usuario.
 * Sin datos de un módulo no se ve ni su menú ni sus cifras, tampoco a través del asistente.
 */
export const MODULES = ["finanzas", "crm", "bi_plus"] as const;
export type Module = (typeof MODULES)[number];

/** Módulos con métricas en el catálogo: los únicos que dan cifras al asistente y a las consultas. */
export const DATA_MODULES = ["finanzas", "crm"] as const satisfies readonly Module[];

export const MODULE_LABELS: Record<Module, string> = {
  finanzas: "Finanzas",
  crm: "CRM",
  bi_plus: "Sentidiño BI+",
};

export const MODULE_DESCRIPTIONS: Record<Module, string> = {
  finanzas: "Resumen, resultados, tesorería, clientes, ventas, compras, informes y previsiones.",
  crm: "Oportunidades, cartera, previsión de contratación y actividad comercial.",
  bi_plus: "Centro de auditoría contable y hallazgos. Las demás áreas se irán añadiendo.",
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

/** Lista guardada en la base de datos: solo módulos conocidos, sin repetir y en orden. */
export function parseModules(value: unknown): Module[] | null {
  if (!Array.isArray(value)) return null;
  return MODULES.filter((module) => value.includes(module));
}

/** Módulos efectivos: los del usuario si los tiene, si no los de su rol, si no los de por defecto. */
export function effectiveModules(role: Role, own: unknown, ofRole: unknown): Module[] {
  if (hasRole(role, "sentidino_admin")) return [...MODULES];
  const custom = parseModules(own);
  if (custom) return custom;
  const configured = parseModules(ofRole);
  if (configured) return configured;
  return [...DEFAULT_ROLE_MODULES[role as ConfigurableRole]];
}

/** Módulo al que pertenece una métrica del catálogo, según su categoría. */
export function moduleOfCategory(category: string | undefined): Module {
  return category === "comercial" ? "crm" : "finanzas";
}

export function moduleDenied(module: Module): string {
  return `Tu usuario no tiene acceso a ${MODULE_LABELS[module]}. Pide a un administrador que te lo active en Ajustes > Usuarios.`;
}
