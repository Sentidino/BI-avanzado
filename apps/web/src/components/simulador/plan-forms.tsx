"use client";

import { Database, FilePlus2 } from "lucide-react";
import { useActionState, useId, useState } from "react";

import { approvePlanAction, createPlanAction, deletePlanAction, updatePlanAction, type PlanActionState } from "@/app/(app)/simulador/actions";
import { Button } from "@/components/ui/button";
import { MONTHS, periodLabel } from "@/lib/simulador-schema";
import { cn } from "@/lib/utils";

const field =
  "h-10 w-full rounded-md border border-input bg-card px-3 text-sm outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive disabled:opacity-60";

/** Un campo con su etiqueta, su ayuda y su error justo debajo, enlazados para el lector de pantalla. */
function Field({ label, help, error, children, className }: { label: string; help?: string; error?: string; children: (ids: { id: string; describedBy?: string; invalid: boolean }) => React.ReactNode; className?: string }) {
  const id = useId();
  const helpId = help ? `${id}-ayuda` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {help ? (
        <span id={helpId} className="text-[13px] text-muted-foreground">
          {help}
        </span>
      ) : null}
      {error ? (
        <span id={errorId} className="text-[13px] font-medium text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  );
}

function Status({ state }: { state: PlanActionState }) {
  if (!state) return null;
  return (
    <p role={state.ok ? "status" : "alert"} className={cn("text-sm", state.ok ? "text-muted-foreground" : "font-medium text-destructive")}>
      {state.message}
    </p>
  );
}

type Company = { id: number; nombre: string };

/** Mes, año y horizonte, con el periodo resultante dicho en palabras. */
function PeriodFields({ year, month, horizon, errors }: { year: number; month: number; horizon: number; errors?: Record<string, string> }) {
  const [values, setValues] = useState({ year, month, horizon });
  const valid = values.year >= 2000 && values.year <= 2100 && values.horizon >= 1 && values.horizon <= 36;
  return (
    <div className="grid gap-3 sm:col-span-2">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Empieza en" error={errors?.mes_inicio}>
          {({ id, describedBy, invalid }) => (
            <select id={id} name="mes_inicio" value={values.month} onChange={(e) => setValues((v) => ({ ...v, month: Number(e.target.value) }))} aria-describedby={describedBy} aria-invalid={invalid} className={field}>
              {MONTHS.map((name, index) => (
                <option key={name} value={index + 1}>
                  {name[0]!.toUpperCase() + name.slice(1)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Del año" error={errors?.anio}>
          {({ id, describedBy, invalid }) => (
            <input id={id} name="anio" type="number" inputMode="numeric" min={2000} max={2100} value={values.year} onChange={(e) => setValues((v) => ({ ...v, year: Number(e.target.value) }))} aria-describedby={describedBy} aria-invalid={invalid} className={cn(field, "tabular-nums")} />
          )}
        </Field>
        <Field label="Durante" help="De 1 a 36 meses." error={errors?.horizonte}>
          {({ id, describedBy, invalid }) => (
            <select id={id} name="horizonte" value={values.horizon} onChange={(e) => setValues((v) => ({ ...v, horizon: Number(e.target.value) }))} aria-describedby={describedBy} aria-invalid={invalid} className={field}>
              {Array.from({ length: 36 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? "mes" : "meses"}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <p aria-live="polite" className="text-[13px] text-muted-foreground">
        {valid ? periodLabel(values.year, values.month, values.horizon) : "Indica un año entre 2000 y 2100."}
      </p>
    </div>
  );
}

/** Tarjeta de opción: un radio de verdad, con el aspecto de una tarjeta. */
function Choice({ name, value, checked, onChange, icon: Icon, title, text, badge }: { name: string; value: string; checked: boolean; onChange: () => void; icon: typeof Database; title: string; text: string; badge?: string }) {
  return (
    <label
      className={cn(
        "relative flex cursor-pointer gap-3 rounded-xl border bg-card p-4 transition-[border-color,box-shadow] hover:border-ring/60 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
        checked ? "border-primary shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border",
      )}
    >
      <input type="radio" name={name} value={value} checked={checked} onChange={onChange} className="sr-only" />
      <span className={cn("mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg", checked ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
        <Icon aria-hidden className="size-[18px]" />
      </span>
      <span className="grid gap-1">
        <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {title}
          {badge ? <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{badge}</span> : null}
        </span>
        <span className="text-[13px] text-muted-foreground">{text}</span>
      </span>
    </label>
  );
}

export function NewPlanForm({ companies, defaults }: { companies: Company[]; defaults: { anio: number; mes_inicio: number; horizonte: number; compartido: boolean } }) {
  const [state, action, pending] = useActionState<PlanActionState, FormData>(createPlanAction, null);
  const [origin, setOrigin] = useState<"odoo" | "cero">(companies.length ? "odoo" : "cero");
  const errors = state?.errores;
  return (
    <form action={action} noValidate className="grid gap-5">
      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-medium">¿Cómo quieres empezar?</legend>
        <div className="grid gap-3 md:grid-cols-2">
          <Choice
            name="origen"
            value="odoo"
            checked={origin === "odoo"}
            onChange={() => setOrigin("odoo")}
            icon={Database}
            title="A partir de mis datos"
            badge={companies.length ? "Recomendado" : undefined}
            text="Partimos de lo que ya tienes en Odoo: ventas, compras, personal y gastos del último año. Tú solo cambias lo que esperas que sea distinto."
          />
          <Choice name="origen" value="cero" checked={origin === "cero"} onChange={() => setOrigin("cero")} icon={FilePlus2} title="Desde cero" text="Para una empresa nueva o una actividad que aún no está en Odoo. Te iremos pidiendo los datos uno a uno." />
        </div>
        {errors?.origen ? <p className="text-[13px] font-medium text-destructive">{errors.origen}</p> : null}
        {origin === "odoo" && !companies.length ? (
          <p className="text-[13px] text-muted-foreground">Todavía no hay datos de Odoo sincronizados: empieza desde cero o sincroniza primero.</p>
        ) : null}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nombre del plan" help="Para reconocerlo luego. Por ejemplo: «Plan 2027» o «Abrir tienda en Vigo»." error={errors?.nombre}>
          {({ id, describedBy, invalid }) => <input id={id} name="nombre" required maxLength={120} defaultValue={`Plan ${defaults.anio}`} aria-describedby={describedBy} aria-invalid={invalid} className={field} />}
        </Field>
        {origin === "odoo" ? (
          <Field label="Empresa" help="La empresa de Odoo de la que tomamos los datos." error={errors?.empresa}>
            {({ id, describedBy, invalid }) => (
              <select id={id} name="empresa" defaultValue={companies[0]?.id ?? ""} aria-describedby={describedBy} aria-invalid={invalid} className={field}>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.nombre}
                  </option>
                ))}
              </select>
            )}
          </Field>
        ) : (
          <input type="hidden" name="empresa" value="" />
        )}
        <PeriodFields year={defaults.anio} month={defaults.mes_inicio} horizon={defaults.horizonte} errors={errors} />
        <label className="flex items-start gap-3 text-sm sm:col-span-2">
          <input type="checkbox" name="compartido" defaultChecked={defaults.compartido} className="mt-0.5 size-4 accent-[var(--primary)]" />
          <span>
            <span className="font-medium">Compartir con el resto de usuarios del simulador</span>
            <span className="block text-[13px] text-muted-foreground">Podrán verlo, pero solo tú podrás cambiarlo. Puedes cambiarlo cuando quieras.</span>
          </span>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || (origin === "odoo" && !companies.length)}>
          {pending ? "Creando el plan…" : "Crear el plan"}
        </Button>
        <Status state={state && !state.ok ? state : null} />
      </div>
    </form>
  );
}

export function EditPlanForm({ plan }: { plan: { id: number; nombre: string; anio: number; mes_inicio: number; horizonte: number; compartido: boolean; revision: number } }) {
  const [state, action, pending] = useActionState<PlanActionState, FormData>(updatePlanAction, null);
  const errors = state?.errores;
  return (
    <form action={action} noValidate className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={plan.id} />
      <input type="hidden" name="revision" value={plan.revision} />
      <Field label="Nombre del plan" error={errors?.nombre} className="sm:col-span-2">
        {({ id, describedBy, invalid }) => <input id={id} name="nombre" required maxLength={120} defaultValue={plan.nombre} aria-describedby={describedBy} aria-invalid={invalid} className={field} />}
      </Field>
      <PeriodFields year={plan.anio} month={plan.mes_inicio} horizon={plan.horizonte} errors={errors} />
      <label className="flex items-start gap-3 text-sm sm:col-span-2">
        <input type="checkbox" name="compartido" defaultChecked={plan.compartido} className="mt-0.5 size-4 accent-[var(--primary)]" />
        <span>
          <span className="font-medium">Compartir con el resto de usuarios del simulador</span>
          <span className="block text-[13px] text-muted-foreground">Podrán verlo, pero solo tú podrás cambiarlo.</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? "Guardando…" : "Guardar cambios"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function ApprovePlanForm({ id, name }: { id: number; name: string }) {
  const [state, action, pending] = useActionState<PlanActionState, FormData>(approvePlanAction, null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="id" value={id} />
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="confirmar" className="mt-0.5 size-4 accent-[var(--primary)]" />
        <span>Quiero aprobar «{name}» como presupuesto. Se congela: no podré cambiar su contenido ni sus datos, y para cambiarlo tendré que crear otro plan. Tus datos reales y Odoo no se tocan.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Aprobando…" : "Aprobar como presupuesto"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function DeletePlanForm({ id, name, approved = false }: { id: number; name: string; approved?: boolean }) {
  const [state, action, pending] = useActionState<PlanActionState, FormData>(deletePlanAction, null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="id" value={id} />
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="confirmar" className="mt-0.5 size-4 accent-[var(--destructive)]" />
        <span>Quiero borrar «{name}» y todo su contenido{approved ? ", también su presupuesto congelado y sus desviaciones" : ""}. No se puede deshacer; tus datos reales y Odoo no se tocan.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? "Borrando…" : "Borrar el plan"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}
