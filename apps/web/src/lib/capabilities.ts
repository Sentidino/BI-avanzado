import type { Role } from "@/lib/roles";

/**
 * Permisos por capacidad (decisión D7). Lo que ya existía sigue con la escala lineal de roles;
 * lo fiscal se decide aquí, porque la asesoría puede más que un lector y menos que un
 * administrador. Una capacidad nunca sustituye al acceso al módulo: se comprueban las dos cosas.
 */
export const CAPABILITIES = {
  /** Territorio y régimen fiscal del cliente. */
  "fiscal.configurar": ["cliente_admin", "asesoria", "sentidino_admin"],
  /** Cargar o corregir una declaración presentada. */
  "fiscal.cargar_declaracion": ["cliente_admin", "asesoria", "sentidino_admin"],
  /** Ajustar a mano un parámetro fiscal para este cliente, con motivo. Quien lo ajusta responde de él. */
  "fiscal.ajustar_parametro": ["cliente_admin", "asesoria", "sentidino_admin"],
  /** Registrar pagos, compensaciones, aplazamientos y ajustes de una deuda tributaria. */
  "fiscal.registrar_pago": ["cliente_admin", "asesoria", "sentidino_admin"],
  /** Registrar ajustes y pagos a cuenta del impuesto sobre sociedades, con su soporte. */
  "fiscal.registrar_ajuste": ["cliente_admin", "asesoria", "sentidino_admin"],
  /** Congelar una base real y crear escenarios de simulación sobre ella. Nunca cambia datos reales. */
  "escenarios.crear": ["cliente_admin", "asesoria", "sentidino_admin"],
  /** Crear y editar planes del simulador de gestión. Nunca cambia datos reales ni escribe en Odoo. */
  "simulador.editar": ["cliente_admin", "asesoria", "sentidino_admin"],
  /** Crear, verificar y retirar reglas normativas: solo Sentidiño, con revisor profesional. */
  "fiscal.verificar_regla": ["sentidino_admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Capability = keyof typeof CAPABILITIES;

export function can(role: Role, capability: Capability): boolean {
  return (CAPABILITIES[capability] as readonly Role[]).includes(role);
}
