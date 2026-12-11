/** Textos del registro de auditoría. Sin acceso a datos, para poder probarlos. */
export const ACTION_GROUPS = {
  accesos: { label: "Accesos", patterns: ["login.%", "instalacion.%"] },
  consultas: { label: "Consultas", patterns: ["informe.consultado", "informe.exportado", "detalle.%", "asistente.pregunta", "analisis.%"] },
  cambios: {
    label: "Cambios de configuración",
    patterns: [
      "usuario.%",
      "odoo.%",
      "plan_cuentas.%",
      "informe.creado",
      "informe.editado",
      "informe.importado",
      "informe.restaurado",
      "informe.restablecido",
      "informe.borrado",
      "plantilla.%",
      "metrica.%",
      "aviso.%",
      "marca.%",
      "sincronizacion.%",
      "previsiones.%",
      "asistente.evaluacion",
      "datos.%",
      "privacidad.%",
      "modulos.%",
      "objetivos.%",
      "liquidez.%",
    ],
  },
} as const;

export type ActionGroup = keyof typeof ACTION_GROUPS;

const LABELS: Record<string, string> = {
  "login.correcto": "Entrada",
  "login.fallido": "Intento de entrada fallido",
  "instalacion.primer_administrador": "Instalación inicial",
  "informe.consultado": "Informe consultado",
  "informe.exportado": "Configuración de informe descargada",
  "detalle.consultado": "Detalle consultado",
  "detalle.exportado": "Detalle exportado",
  "asistente.pregunta": "Pregunta al asistente",
  "asistente.evaluacion": "Evaluación del asistente",
  "usuario.creado": "Usuario creado",
  "usuario.actualizado": "Usuario modificado",
  "usuario.contraseña_cambiada": "Contraseña cambiada",
  "odoo.conexion.guardar": "Conexión con Odoo guardada",
  "odoo.conexion.probar": "Conexión con Odoo probada",
  "odoo.conexion.borrar_clave": "Clave de Odoo borrada",
  "plan_cuentas.asignar": "Cuenta reasignada",
  "informe.creado": "Informe creado",
  "informe.editado": "Informe modificado",
  "informe.importado": "Informe importado",
  "informe.restaurado": "Versión de informe restaurada",
  "informe.restablecido": "Informe restablecido",
  "informe.borrado": "Informe borrado",
  "plantilla.aplicada": "Plantilla aplicada",
  "metrica.guardada": "Métrica guardada",
  "metrica.borrada": "Métrica borrada",
  "aviso.creado": "Aviso creado",
  "aviso.cambiado": "Aviso activado o pausado",
  "aviso.borrado": "Aviso borrado",
  "marca.actualizada": "Marca modificada",
  "sincronizacion.manual": "Sincronización lanzada a mano",
  "sincronizacion.frecuencia": "Frecuencia de sincronización cambiada",
  "previsiones.recalcular": "Previsiones recalculadas",
  "datos.exportados": "Datos del cliente exportados",
  "privacidad.contactos": "Contactos de privacidad cambiados",
  "modulos.rol": "Módulos por rol cambiados",
  "objetivos.guardados": "Objetivos de contratación guardados",
  "crm.aviso": "Aviso del CRM atendido, pospuesto o descartado",
  "liquidez.alta": "Dato de liquidez registrado",
  "liquidez.retirada": "Dato de liquidez retirado",
  "analisis.explicado": "Análisis explicado",
  "analisis.preguntado": "Pregunta sobre un análisis",
  "analisis.declaracion": "Declaración sobre un análisis",
  "analisis.simulado": "Simulación sobre un análisis",
};

export function actionLabel(action: string): string {
  return LABELS[action] ?? action;
}

const matches = (action: string, pattern: string) =>
  pattern.endsWith("%") ? action.startsWith(pattern.slice(0, -1)) : action === pattern;

export function groupOf(action: string): ActionGroup {
  for (const [group, { patterns }] of Object.entries(ACTION_GROUPS) as [ActionGroup, { patterns: readonly string[] }][]) {
    if (patterns.some((pattern) => matches(action, pattern))) return group;
  }
  return "cambios";
}

function plain(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "sí" : "no";
  if (Array.isArray(value)) return value.map(plain).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([key, inner]) => `${key} ${plain(inner)}`)
      .join(", ");
  }
  return String(value);
}

/** El detalle de una línea en una frase: «desde: 2026-01-01 · hasta: 2026-12-31». */
export function describeDetail(detail: Record<string, unknown>): string {
  const text = Object.entries(detail)
    .map(([key, value]) => [key, plain(value)] as const)
    .filter(([, value]) => value !== "")
    .map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`)
    .join(" · ");
  return text.length > 220 ? `${text.slice(0, 219)}…` : text;
}

/** De los parámetros de una página, los que dicen qué se estaba mirando. */
export function viewFilters(params: Record<string, string | string[] | undefined>): Record<string, string> {
  const filters: Record<string, string> = {};
  for (const [key, value] of Object.entries(params).sort(([a], [b]) => a.localeCompare(b))) {
    const text = Array.isArray(value) ? value.join(",") : value;
    if (text && /^[a-z_]{1,30}$/.test(key) && Object.keys(filters).length < 12) filters[key] = text.slice(0, 120);
  }
  return filters;
}
