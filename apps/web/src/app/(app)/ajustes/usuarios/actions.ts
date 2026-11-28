"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { passwordProblem } from "@/lib/password";
import { clientIp } from "@/lib/request";
import { hasRole, isRole, type Role } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { CONFIGURABLE_ROLES, parseAddonModules, parseModules, ROLE_MODULES, type Module } from "@/lib/modules";
import { createUser, EmailTakenError, listUsers, saveRoleModules, setPassword, updateUser, type DataScope } from "@/lib/users";

export type UserActionState = { ok: boolean; message: string } | null;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Un administrador del cliente no puede dar ni tocar el rol de administrador de Sentidiño. */
const canAssign = (actor: Role, role: Role) => role !== "sentidino_admin" || hasRole(actor, "sentidino_admin");

/** El ámbito de datos solo tiene sentido para lectores: un administrador lo ve todo. */
function scopeFrom(form: FormData, role: Role): DataScope {
  const value = Number(form.get("comercial"));
  return { comercial: role === "lector" && Number.isInteger(value) && value > 0 ? value : null };
}

/** Módulos propios elegidos en el formulario, o null si hereda los de su rol. */
function modulesFrom(form: FormData, role: Role): Module[] | null {
  if (role === "sentidino_admin" || form.get("modulos_modo") !== "propios") return null;
  return parseModules(form.getAll("modulo")) ?? [];
}

/**
 * Módulos que se activan solo para esta persona (decisión S8: el simulador). Sentidiño ya lo ve todo
 * y quien solo ve su cartera comercial no puede tenerlos: se ignoran.
 */
function addonsFrom(form: FormData, role: Role, scope: DataScope): Module[] {
  if (role === "sentidino_admin" || scope.comercial) return [];
  return parseAddonModules(form.getAll("adicional"));
}

export async function addUser(_previous: UserActionState, form: FormData): Promise<UserActionState> {
  const actor = await requireRole("cliente_admin");
  const name = String(form.get("nombre") ?? "").trim();
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const role = form.get("rol");
  if (name.length < 2 || name.length > 200) return { ok: false, message: "Escribe el nombre de la persona." };
  if (!EMAIL.test(email) || email.length > 320) return { ok: false, message: "El correo no es válido." };
  if (!isRole(role) || !canAssign(actor.role, role)) return { ok: false, message: "No puedes asignar ese rol." };
  const problem = passwordProblem(password);
  if (problem) return { ok: false, message: problem };
  const scope = scopeFrom(form, role);
  const modules = modulesFrom(form, role);
  const addons = addonsFrom(form, role, scope);
  try {
    const id = await createUser({ tenantId: actor.tenantId, email, name, password, role, scope, modules, addons });
    await audit({
      tenantId: actor.tenantId,
      userId: actor.id,
      action: "usuario.creado",
      entity: "user",
      entityId: id,
      detail: { rol: role, comercial: scope.comercial, modulos: modules ?? "los de su rol", adicionales: addons },
      ip: await clientIp(),
    });
  } catch (error) {
    if (error instanceof EmailTakenError) return { ok: false, message: "Ya hay un usuario con ese correo." };
    throw error;
  }
  revalidatePath("/ajustes/usuarios");
  return { ok: true, message: `Usuario creado. Pásale la contraseña a ${name} por un canal seguro.` };
}

export async function saveUser(_previous: UserActionState, form: FormData): Promise<UserActionState> {
  const actor = await requireRole("cliente_admin");
  const id = String(form.get("id") ?? "");
  const role = form.get("rol");
  const active = form.get("activo") === "on";
  const target = (await listUsers(actor.tenantId)).find((user) => user.id === id);
  if (!target) return { ok: false, message: "Ese usuario no existe." };
  if (!isRole(role) || !canAssign(actor.role, role) || !canAssign(actor.role, target.role)) {
    return { ok: false, message: "No puedes cambiar ese rol." };
  }
  // Nadie se quita a sí mismo el acceso: evitaría que el cliente se quede sin administrador.
  if (target.id === actor.id && (role !== actor.role || !active)) {
    return { ok: false, message: "No puedes cambiar tu propio rol ni desactivarte." };
  }
  const scope = scopeFrom(form, role);
  const modules = modulesFrom(form, role);
  const addons = addonsFrom(form, role, scope);
  await updateUser(actor.tenantId, id, { role, active, scope, modules, addons });
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: "usuario.actualizado",
    entity: "user",
    entityId: id,
    detail: { rol: role, activo: active, comercial: scope.comercial, modulos: modules ?? "los de su rol", adicionales: addons },
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/usuarios");
  return { ok: true, message: "Guardado." };
}

export async function changePassword(_previous: UserActionState, form: FormData): Promise<UserActionState> {
  const actor = await requireRole("cliente_admin");
  const id = String(form.get("id") ?? "");
  const password = String(form.get("password") ?? "");
  const target = (await listUsers(actor.tenantId)).find((user) => user.id === id);
  if (!target || !canAssign(actor.role, target.role)) return { ok: false, message: "No puedes cambiar esa contraseña." };
  const problem = passwordProblem(password);
  if (problem) return { ok: false, message: problem };
  await setPassword(actor.tenantId, id, password);
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: "usuario.contraseña_cambiada",
    entity: "user",
    entityId: id,
    ip: await clientIp(),
  });
  return { ok: true, message: "Contraseña cambiada. Las sesiones que esa persona tuviera abiertas se han cerrado." };
}

/** Módulos que ve cada rol. Los cambios valen desde la siguiente página que abra cada persona. */
export async function saveRoleModulesAction(_previous: UserActionState, form: FormData): Promise<UserActionState> {
  const actor = await requireRole("cliente_admin");
  const saved: Record<string, Module[]> = {};
  for (const role of CONFIGURABLE_ROLES) {
    // El simulador nunca se da por rol (decisión S8): solo se ofrecen los módulos configurables.
    const modules = ROLE_MODULES.filter((module) => form.get(`${role}:${module}`) === "on");
    await saveRoleModules(actor.tenantId, role, modules);
    saved[role] = modules;
  }
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: "modulos.rol",
    entity: "tenant",
    entityId: actor.tenantId,
    detail: saved,
    ip: await clientIp(),
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Módulos guardados." };
}
