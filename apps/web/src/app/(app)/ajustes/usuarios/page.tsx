import type { Metadata } from "next";
import { Suspense } from "react";

import { Badge } from "@/components/ui/badge";
import { attempt, engineFetch } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { hasRole, ROLE_LABELS, ROLES, type Role } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { DEFAULT_ROLE_MODULES, MODULE_LABELS, type ConfigurableRole, type Module } from "@/lib/modules";
import { listUsers, roleModules } from "@/lib/users";

import { NewUserForm, RoleModulesForm, UserRow, type Salesperson } from "./forms";

export const metadata: Metadata = { title: "Usuarios" };

/** Comerciales de Odoo, para limitar a un usuario a la cartera de uno de ellos. */
async function salespeople(tenantId: string): Promise<Salesperson[]> {
  const loaded = await attempt(engineFetch("/reports/salespeople", { tenantId }));
  if (!loaded.ok || !Array.isArray(loaded.data)) return [];
  return (loaded.data as { id: unknown; nombre: unknown }[]).flatMap((value) =>
    typeof value.id === "number" && typeof value.nombre === "string" ? [{ id: value.id, nombre: value.nombre }] : [],
  );
}

async function Users() {
  const actor = await requireRole("cliente_admin");
  const [users, people, configured] = await Promise.all([listUsers(actor.tenantId), salespeople(actor.tenantId), roleModules(actor.tenantId)]);
  const byRole: Record<ConfigurableRole, Module[]> = {
    lector: configured.lector ?? DEFAULT_ROLE_MODULES.lector,
    asesoria: configured.asesoria ?? DEFAULT_ROLE_MODULES.asesoria,
    cliente_admin: configured.cliente_admin ?? DEFAULT_ROLE_MODULES.cliente_admin,
  };
  // Un administrador del cliente no da el rol de Sentidiño.
  const roles = [...ROLES].reverse().filter((role) => role !== "sentidino_admin" || hasRole(actor.role, "sentidino_admin")) as Role[];
  return (
    <>
      <section aria-labelledby="modulos" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="modulos" className="text-base font-semibold tracking-tight">Qué ve cada rol</h2>
        <p className="mt-1 mb-4 max-w-[70ch] text-sm text-muted-foreground">
          Módulos que ve cada rol por defecto. A una persona concreta se le pueden dar otros más abajo. Quien no tiene un módulo no
          ve su menú ni sus cifras, tampoco a través del asistente. El Simulador de gestión no se da por rol: se activa persona a
          persona. Los administradores de Sentidiño lo ven todo.
        </p>
        <RoleModulesForm current={byRole} />
      </section>
      <section aria-labelledby="nuevo" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="nuevo" className="text-base font-semibold tracking-tight">Nuevo usuario</h2>
        <p className="mt-1 mb-4 max-w-[70ch] text-sm text-muted-foreground">
          Un lector solo consulta. Si le asignas la cartera de un comercial, verá únicamente las ventas, facturas y pedidos de
          ese comercial, y no verá resultados, tesorería ni previsiones, que son de toda la empresa.
        </p>
        <NewUserForm roles={roles} people={people} roleModules={byRole} />
        {people.length === 0 ? (
          <p className="mt-3 text-[13px] text-muted-foreground">
            Todavía no hay comerciales que elegir: aparecen tras sincronizar pedidos o facturas con comercial asignado en Odoo.
          </p>
        ) : null}
      </section>
      <ul className="grid gap-3">
        {users.map((user) => (
          <li key={user.id} className="grid gap-4 rounded-xl border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold tracking-tight">
                  {user.name}
                  {user.id === actor.id ? <Badge variant="secondary">Tú</Badge> : null}
                  {user.active ? null : <Badge variant="outline">Sin acceso</Badge>}
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {user.email} · {ROLE_LABELS[user.role]}
                  {user.scope.comercial
                    ? ` · solo la cartera de ${people.find((person) => person.id === user.scope.comercial)?.nombre ?? `comercial n.º ${user.scope.comercial}`}`
                    : ""}
                  {` · ${user.modules.length ? user.modules.map((m) => MODULE_LABELS[m]).join(" y ") : "ningún módulo"}`}
                </p>
              </div>
              <p className="text-[13px] text-muted-foreground">
                {user.lastLogin ? `Último acceso: ${formatDateTime(user.lastLogin)}` : "Todavía no ha entrado"}
              </p>
            </div>
            <UserRow
              user={{
                id: user.id,
                role: user.role,
                active: user.active,
                scope: user.scope.comercial,
                ownModules: user.ownModules,
                addonModules: user.addonModules,
                roleModules: user.role === "sentidino_admin" ? [] : byRole[user.role],
              }}
              roles={roles}
              people={people}
              self={user.id === actor.id}
              locked={user.role === "sentidino_admin" && !hasRole(actor.role, "sentidino_admin")}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Usuarios</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">Quién puede entrar, con qué rol y qué datos ve cada persona.</p>
      </header>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Users />
      </Suspense>
    </div>
  );
}
