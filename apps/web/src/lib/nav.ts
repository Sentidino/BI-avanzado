/**
 * Menú principal: grupos y enlaces según los módulos y el rol del usuario. Las páginas y el motor
 * vuelven a comprobar el acceso; esto solo decide qué se enseña. Sin acceso a datos, para probarlo.
 */
import { DATA_MODULES, type Module } from "@/lib/modules";
import { hasRole, type Role } from "@/lib/roles";

/** Nombre del icono (Lucide). El componente cliente lo traduce: las funciones no viajan al cliente. */
export type NavIcon =
  | "resumen"
  | "mi_dashboard"
  | "resultados"
  | "tesoreria"
  | "clientes"
  | "buscar_cliente"
  | "ranking_clientes"
  | "proyectos"
  | "alertas_proyectos"
  | "ventas"
  | "compras"
  | "informes"
  | "previsiones"
  | "analisis"
  | "hoy"
  | "prevision"
  | "actividad"
  | "contratacion"
  | "suscripciones"
  | "llamada"
  | "linkedin"
  | "preguntar"
  | "ajustes"
  | "auditoria"
  | "hallazgos"
  | "diagnostico"
  | "situacion"
  | "recomendaciones"
  | "plan"
  | "escenarios"
  | "fiscal"
  | "cierre"
  | "ganadas"
  | "velocidad"
  | "simulador";

export type NavItem = {
  /** Ruta que marca el enlace como activo (y sus subrutas, salvo `exact`). */
  href: string;
  /** Destino, si no es la propia ruta. */
  to?: string;
  exact?: boolean;
  /** Rutas propias que no cuentan como esta entrada, porque tienen la suya en el menú. */
  except?: string[];
  label: string;
  icon: NavIcon;
};

export type NavGroup = { id: string; label: string; items: NavItem[] };

const FINANCE: NavItem[] = [
  { href: "/resumen", label: "Resumen", icon: "resumen" },
  { href: "/mi-dashboard", label: "Mi dashboard", icon: "mi_dashboard" },
  { href: "/resultados", label: "Resultados", icon: "resultados" },
  { href: "/tesoreria", label: "Tesorería", icon: "tesoreria" },
  { href: "/clientes", label: "Clientes", icon: "clientes", except: ["/clientes/buscar", "/clientes/ranking"] },
  { href: "/clientes/ranking", label: "Ranking de clientes", icon: "ranking_clientes" },
  { href: "/clientes/buscar", label: "Buscar un cliente", icon: "buscar_cliente" },
  { href: "/proyectos", label: "Proyectos", icon: "proyectos", except: ["/proyectos/alertas"] },
  { href: "/proyectos/alertas", label: "Alertas de proyectos", icon: "alertas_proyectos" },
  { href: "/ventas", label: "Ventas", icon: "ventas" },
  { href: "/compras", label: "Compras", icon: "compras" },
  { href: "/previsiones", label: "Previsiones", icon: "previsiones" },
  { href: "/analisis-financiero", label: "Análisis financiero II", icon: "analisis" },
  { href: "/informes", label: "Informes", icon: "informes" },
];

/** Informes comerciales con su propia entrada en el menú: «Informes comerciales» no se marca en ellos. */
const CRM_OWN_REPORTS = ["/crm/informes/cierre", "/crm/informes/ganadas", "/crm/informes/velocidad"];

const CRM: NavItem[] = [
  { href: "/crm/hoy", label: "Acción de hoy", icon: "hoy" },
  { href: "/crm/llamada", label: "Preparar la llamada", icon: "llamada" },
  { href: "/crm", label: "Previsión", icon: "prevision", exact: true },
  { href: "/crm/informes/cierre", label: "Previsión de cierre", icon: "cierre" },
  { href: "/crm/informes/ganadas", label: "Ganadas y perdidas", icon: "ganadas" },
  { href: "/crm/informes/velocidad", label: "Velocidad", icon: "velocidad" },
  { href: "/crm/actividad", label: "Actividad", icon: "actividad" },
  { href: "/crm/contratacion", label: "Contratación", icon: "contratacion" },
  { href: "/crm/suscripciones", label: "Suscripciones e instalaciones", icon: "suscripciones" },
];

/** Sentidiño BI+: solo lo que ya funciona. Las demás áreas aparecen cuando se construyan. */
const BI_PLUS: NavItem[] = [
  { href: "/bi-plus/situacion", label: "Situación de la empresa", icon: "situacion" },
  { href: "/bi-plus/recomendaciones", label: "Mejoras y recomendaciones", icon: "recomendaciones" },
  { href: "/bi-plus", label: "Centro de auditoría", icon: "auditoria", exact: true },
  { href: "/bi-plus/hallazgos", label: "Hallazgos", icon: "hallazgos" },
  { href: "/bi-plus/diagnostico", label: "Diagnóstico de negocio", icon: "diagnostico" },
  { href: "/bi-plus/plan", label: "Plan de mejora", icon: "plan" },
  { href: "/bi-plus/escenarios", label: "Escenarios", icon: "escenarios" },
  { href: "/bi-plus/fiscalidad", label: "Fiscalidad", icon: "fiscal" },
];

/** Simulador de gestión: presupuestos y previsiones sobre los datos de la empresa. */
const SIMULATOR: NavItem[] = [{ href: "/simulador", label: "Mis planes", icon: "simulador" }];

export function navFor(user: { modules: Module[]; role: Role }): NavGroup[] {
  const groups: NavGroup[] = [];
  if (user.modules.includes("finanzas")) groups.push({ id: "finanzas", label: "Finanzas", items: FINANCE });
  if (user.modules.includes("crm")) {
    // Cada informe comprueba el acceso: los comerciales ven los suyos y la administración, todos.
    groups.push({ id: "crm", label: "CRM y ventas", items: [...CRM, { href: "/crm/informes", label: "Informes comerciales", icon: "informes", except: CRM_OWN_REPORTS }, { href: "/crm/linkedin", label: "LinkedIn", icon: "linkedin" }] });
  }
  if (user.modules.includes("bi_plus")) groups.push({ id: "bi_plus", label: "Sentidiño BI+", items: BI_PLUS });
  if (user.modules.includes("simulador")) groups.push({ id: "simulador", label: "Simulador de gestión", items: SIMULATOR });
  const tools: NavItem[] = [];
  // El asistente responde con métricas del catálogo: sin Finanzas ni CRM no tiene nada que contestar.
  if (DATA_MODULES.some((module) => user.modules.includes(module))) tools.push({ href: "/preguntar", label: "Preguntar", icon: "preguntar" });
  if (hasRole(user.role, "cliente_admin")) tools.push({ href: "/ajustes", to: "/ajustes/datos", label: "Ajustes", icon: "ajustes" });
  if (tools.length) groups.push({ id: "herramientas", label: "Herramientas", items: tools });
  return groups;
}

/** Si un enlace corresponde a la página actual. */
export function isActive(item: Pick<NavItem, "href" | "exact" | "except">, pathname: string): boolean {
  if (item.except?.some((path) => pathname === path || pathname.startsWith(`${path}/`))) return false;
  return pathname === item.href || (!item.exact && pathname.startsWith(`${item.href}/`));
}

/** Cookie del menú plegado. Es una preferencia de interfaz, sin datos personales. */
export const SIDEBAR_COOKIE = "menu";
