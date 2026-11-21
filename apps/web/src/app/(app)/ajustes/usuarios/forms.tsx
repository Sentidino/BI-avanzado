"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { ROLE_LABELS, type Role } from "@/lib/roles";
import { cn } from "@/lib/utils";

import { addUser, changePassword, saveUser, type UserActionState } from "./actions";

export type Salesperson = { id: number; nombre: string };

const field =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60";

function Result({ state }: { state: UserActionState }) {
  if (!state) return null;
  return (
    <span role="status" className={cn("text-[13px]", state.ok ? "text-muted-foreground" : "text-destructive")}>
      {state.message}
    </span>
  );
}

/** Rol y ámbito de datos. El ámbito solo se ofrece a lectores: un administrador lo ve todo. */
function RoleAndScope({ roles, role, scope, people, disabled }: { roles: Role[]; role: Role; scope: number | null; people: Salesperson[]; disabled?: boolean }) {
  const [current, setCurrent] = useState(role);
  const known = scope === null || people.some((person) => person.id === scope);
  return (
    <>
      <label className="grid gap-1 text-[13px] font-medium">
        Rol
        <select name="rol" value={current} onChange={(event) => setCurrent(event.target.value as Role)} disabled={disabled} className={field}>
          {roles.map((item) => (
            <option key={item} value={item}>
              {ROLE_LABELS[item]}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Qué datos ve
        <select name="comercial" defaultValue={scope ?? ""} disabled={current !== "lector"} className={field}>
          <option value="">Todos los datos</option>
          {!known && scope !== null ? <option value={scope}>Comercial n.º {scope}</option> : null}
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              Solo la cartera de {person.nombre}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function NewUserForm({ roles, people }: { roles: Role[]; people: Salesperson[] }) {
  const [state, action, pending] = useActionState<UserActionState, FormData>(addUser, null);
  // Nombre y correo controlados: si el alta falla, se conservan para corregir. La contraseña no.
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="grid gap-1 text-[13px] font-medium">
        Nombre
        <input name="nombre" required maxLength={200} autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Correo
        <input name="email" type="email" required maxLength={320} autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Contraseña inicial
        <input name="password" type="password" required minLength={12} autoComplete="new-password" className={field} />
        <span className="font-normal text-muted-foreground">Al menos 12 caracteres.</span>
      </label>
      <RoleAndScope roles={roles} role="lector" scope={null} people={people} />
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Creando…" : "Crear usuario"}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function UserRow({
  user,
  roles,
  people,
  self,
  locked,
}: {
  user: { id: string; role: Role; active: boolean; scope: number | null };
  roles: Role[];
  people: Salesperson[];
  /** Es el propio administrador: no puede quitarse el acceso. */
  self: boolean;
  /** No se puede tocar (administrador de Sentidiño visto por un administrador del cliente). */
  locked: boolean;
}) {
  const [state, action, pending] = useActionState<UserActionState, FormData>(saveUser, null);
  const [passwordState, passwordAction, passwordPending] = useActionState<UserActionState, FormData>(changePassword, null);
  if (locked) return <p className="text-[13px] text-muted-foreground">Lo gestiona Sentidiño.</p>;
  return (
    <div className="grid gap-3">
      <form action={action} className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto_auto]">
        <input type="hidden" name="id" value={user.id} />
        {/* Un control deshabilitado no viaja en el formulario: el rol propio va en un campo oculto. */}
        {self ? <input type="hidden" name="rol" value={user.role} /> : null}
        <RoleAndScope roles={roles} role={user.role} scope={user.scope} people={people} disabled={self} />
        <label className="inline-flex h-9 items-center gap-2 text-[13px]">
          <input type="checkbox" name="activo" defaultChecked={user.active} disabled={self} className="size-4 accent-[var(--primary)]" />
          Puede entrar
        </label>
        {self ? <input type="hidden" name="activo" value="on" /> : null}
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
        <div className="sm:col-span-4">
          <Result state={state} />
        </div>
      </form>
      <details className="text-[13px]">
        <summary className="cursor-pointer text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          Cambiar contraseña
        </summary>
        <form action={passwordAction} className="mt-2 flex flex-wrap items-center gap-2">
          <input type="hidden" name="id" value={user.id} />
          <input name="password" type="password" required minLength={12} autoComplete="new-password" aria-label="Contraseña nueva" className={cn(field, "w-64")} />
          <Button type="submit" size="sm" variant="outline" disabled={passwordPending}>
            {passwordPending ? "Cambiando…" : "Cambiar"}
          </Button>
          <Result state={passwordState} />
        </form>
      </details>
    </div>
  );
}
