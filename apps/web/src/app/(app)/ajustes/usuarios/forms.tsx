"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { CONFIGURABLE_ROLES, MODULE_DESCRIPTIONS, MODULE_LABELS, ROLE_MODULES, USER_ONLY_MODULES, type ConfigurableRole, type Module } from "@/lib/modules";
import { ROLE_LABELS, type Role } from "@/lib/roles";
import { cn } from "@/lib/utils";

import { addUser, changePassword, saveRoleModulesAction, saveUser, type UserActionState } from "./actions";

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
function RoleAndScope({ roles, role, scope, people, disabled, onRole }: { roles: Role[]; role: Role; scope: number | null; people: Salesperson[]; disabled?: boolean; onRole?: (role: Role) => void }) {
  const [current, setCurrent] = useState(role);
  const known = scope === null || people.some((person) => person.id === scope);
  return (
    <>
      <label className="grid gap-1 text-[13px] font-medium">
        Rol
        <select name="rol" value={current} onChange={(event) => {
            setCurrent(event.target.value as Role);
            onRole?.(event.target.value as Role);
          }}
          disabled={disabled} className={field}>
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

/** Módulos de un usuario: los de su rol o unos propios. Sentidiño lo ve todo siempre. */
function ModulesField({ own, roleModules, disabled }: { own: Module[] | null; roleModules: Module[]; disabled?: boolean }) {
  const [custom, setCustom] = useState(own !== null);
  const [chosen, setChosen] = useState<Module[]>(own ?? roleModules);
  if (disabled) {
    return <p className="text-[13px] text-muted-foreground sm:col-span-full">Ve todos los módulos.</p>;
  }
  return (
    <fieldset className="grid gap-2 text-[13px] sm:col-span-full">
      <legend className="mb-1 font-medium">Módulos que ve</legend>
      <input type="hidden" name="modulos_modo" value={custom ? "propios" : "rol"} />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <label className="inline-flex items-center gap-2">
          <input type="radio" checked={!custom} onChange={() => setCustom(false)} className="size-4 accent-[var(--primary)]" />
          Los de su rol ({roleModules.length ? roleModules.map((m) => MODULE_LABELS[m]).join(", ") : "ninguno"})
        </label>
        <label className="inline-flex items-center gap-2">
          <input type="radio" checked={custom} onChange={() => setCustom(true)} className="size-4 accent-[var(--primary)]" />
          Elegir para esta persona
        </label>
      </div>
      {custom ? (
        <div className="flex flex-wrap gap-x-5 gap-y-2 pl-1">
          {ROLE_MODULES.map((module) => (
            <label key={module} className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                name="modulo"
                value={module}
                checked={chosen.includes(module)}
                onChange={(event) => setChosen((current) => (event.target.checked ? [...current, module] : current.filter((m) => m !== module)))}
                className="size-4 accent-[var(--primary)]"
              />
              {MODULE_LABELS[module]}
            </label>
          ))}
        </div>
      ) : null}
    </fieldset>
  );
}

/**
 * Módulos que se activan solo para esta persona (hoy, el simulador). No dependen de su rol ni de su
 * lista propia. Quien solo ve su cartera comercial no puede tenerlos: el servidor lo ignora.
 */
function AddonModulesField({ addons, disabled }: { addons: Module[]; disabled?: boolean }) {
  if (disabled) return null;
  return (
    <fieldset className="grid gap-1 text-[13px] sm:col-span-full">
      <legend className="mb-1 font-medium">Módulos que se activan solo para esta persona</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {USER_ONLY_MODULES.map((module) => (
          <label key={module} className="inline-flex items-center gap-2">
            <input type="checkbox" name="adicional" value={module} defaultChecked={addons.includes(module)} className="size-4 accent-[var(--primary)]" />
            {MODULE_LABELS[module]}
          </label>
        ))}
      </div>
      <p className="text-muted-foreground">No se aplica a quien solo ve la cartera de un comercial: el simulador trabaja con los datos de toda la empresa.</p>
    </fieldset>
  );
}

/** Qué ve cada rol por defecto. Sentidiño no se configura: lo ve todo. */
export function RoleModulesForm({ current }: { current: Record<ConfigurableRole, Module[]> }) {
  const [state, action, pending] = useActionState<UserActionState, FormData>(saveRoleModulesAction, null);
  const [values, setValues] = useState(current);
  const toggle = (role: ConfigurableRole, module: Module, on: boolean) =>
    setValues((all) => ({ ...all, [role]: on ? [...all[role], module] : all[role].filter((m) => m !== module) }));
  return (
    <form action={action} className="grid gap-4">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[480px] text-sm">
          <caption className="sr-only">Módulos que ve cada rol</caption>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="py-2 pr-4 font-medium">Rol</th>
              {ROLE_MODULES.map((module) => (
                <th key={module} scope="col" className="px-4 py-2 font-medium" title={MODULE_DESCRIPTIONS[module]}>
                  {MODULE_LABELS[module]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CONFIGURABLE_ROLES.map((role) => (
              <tr key={role} className="border-b last:border-0">
                <th scope="row" className="py-2.5 pr-4 text-left font-medium">{ROLE_LABELS[role]}</th>
                {ROLE_MODULES.map((module) => (
                  <td key={module} className="px-4 py-2.5">
                    <input
                      type="checkbox"
                      name={`${role}:${module}`}
                      aria-label={`${ROLE_LABELS[role]} ve ${MODULE_LABELS[module]}`}
                      checked={values[role].includes(module)}
                      onChange={(event) => toggle(role, module, event.target.checked)}
                      className="size-4 accent-[var(--primary)]"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar módulos por rol"}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function NewUserForm({ roles, people, roleModules }: { roles: Role[]; people: Salesperson[]; roleModules: Record<ConfigurableRole, Module[]> }) {
  const [state, action, pending] = useActionState<UserActionState, FormData>(addUser, null);
  // Nombre y correo controlados: si el alta falla, se conservan para corregir. La contraseña no.
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("lector");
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
      <RoleAndScope roles={roles} role="lector" scope={null} people={people} onRole={setRole} />
      {/* «Los de su rol» son los del rol elegido, no siempre los del lector. */}
      <ModulesField own={null} roleModules={role === "sentidino_admin" ? [] : roleModules[role]} disabled={role === "sentidino_admin"} />
      <AddonModulesField addons={[]} disabled={role === "sentidino_admin"} />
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
  user: { id: string; role: Role; active: boolean; scope: number | null; ownModules: Module[] | null; addonModules: Module[]; roleModules: Module[] };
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
        <ModulesField own={user.ownModules} roleModules={user.roleModules} disabled={user.role === "sentidino_admin"} />
        <AddonModulesField addons={user.addonModules} disabled={user.role === "sentidino_admin"} />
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
