import "server-only";

import { cache } from "react";

import { auth } from "@/auth";
import { EngineError } from "@/lib/engine";
import { moduleDenied, type Module } from "@/lib/modules";
import { findActiveUserById, type AppUser, type DataScope } from "@/lib/users";

/**
 * Ámbito de datos del usuario de la petición. Se aplica en las funciones que hablan con el motor
 * (no en las páginas), así ninguna pantalla, tabla ni herramienta del asistente puede saltárselo.
 *
 * Sin una sesión válida falla: las tareas internas (la sincronización programada) no piden cifras,
 * así que nada legítimo llega aquí sin usuario.
 */
const currentUser = cache(async (): Promise<AppUser> => {
  const session = await auth();
  const id = session?.user?.id;
  const user = id ? await findActiveUserById(id, session.user.loginAt) : null;
  // Sin usuario válido no hay datos: nunca se cae en «lo ve todo».
  if (!user) throw new EngineError("restricted", "Tu sesión ha caducado. Vuelve a entrar.");
  return user;
});

export const currentScope = cache(async (): Promise<DataScope> => (await currentUser()).scope);

/** Módulos que ve el usuario de la petición. */
export const currentModules = cache(async (): Promise<Module[]> => (await currentUser()).modules);

/** Exige un módulo para devolver datos. Se llama en las funciones que hablan con el motor. */
export async function requireModuleData(module: Module): Promise<void> {
  if (!(await currentModules()).includes(module)) throw new EngineError("restricted", moduleDenied(module));
  // BI+ (hallazgos, plan, diagnóstico, fiscalidad) es de toda la empresa y no se puede limitar a una cartera.
  if (module === "bi_plus" && (await currentScope()).comercial) throw restricted();
}

export const RESTRICTED_MESSAGE =
  "Tu usuario solo ve los datos de su cartera comercial, y esta información no se puede limitar a ella.";

export function restricted(): EngineError {
  return new EngineError("restricted", RESTRICTED_MESSAGE);
}

/**
 * Filtros de una consulta de métricas con el ámbito aplicado. Si alguna métrica no se puede
 * filtrar por comercial, la consulta entera se deniega: enseñarla sería enseñar cifras de toda
 * la empresa.
 */
export function scopedFilters(
  scope: DataScope,
  metrics: string[],
  filters: Record<string, (number | string)[]> | undefined,
  filterable: (metric: string) => readonly string[] | undefined,
): Record<string, (number | string)[]> | undefined {
  if (!scope.comercial) return filters;
  for (const metric of metrics) {
    if (!filterable(metric)?.includes("comercial")) throw restricted();
  }
  // El comercial del usuario manda sobre cualquier otro que viniera en la petición.
  return { ...filters, comercial: [scope.comercial] };
}
