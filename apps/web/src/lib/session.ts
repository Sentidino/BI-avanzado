import { can, type Capability } from "@/lib/capabilities";
import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { auth } from "@/auth";
import { hasRole, type Role } from "@/lib/roles";
import { findActiveUserById, type AppUser } from "@/lib/users";

/**
 * Usuario de la petición actual. Vuelve a leerlo de la base de datos en cada petición,
 * de modo que desactivar a un usuario o cambiarle el rol tiene efecto inmediato.
 */
export const getCurrentUser = cache(async (): Promise<AppUser> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) redirect("/login");
  const user = await findActiveUserById(id, session.user.loginAt);
  if (!user) redirect("/login");
  return user;
});

/** Exige un rol mínimo. Se llama en cada página, acción y route handler que lo necesite. */
export async function requireRole(minimum: Role): Promise<AppUser> {
  const user = await getCurrentUser();
  if (!hasRole(user.role, minimum)) redirect("/sin-permiso");
  return user;
}

/** Exige una capacidad concreta (ver `lib/capabilities`). */
export async function requireCapability(capability: Capability): Promise<AppUser> {
  const user = await getCurrentUser();
  if (!can(user.role, capability)) redirect("/sin-permiso");
  return user;
}

/** Variante para route handlers: devuelve null en vez de redirigir. */
export async function getApiUser(): Promise<AppUser | null> {
  const session = await auth();
  const id = session?.user?.id;
  return id ? findActiveUserById(id, session.user.loginAt) : null;
}
