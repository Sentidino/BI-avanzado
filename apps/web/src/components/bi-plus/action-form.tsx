"use client";

import { useActionState } from "react";

import { createActionAction, updateActionAction, type PlanActionState } from "@/app/(app)/bi-plus/plan/actions";
import { Button } from "@/components/ui/button";
import { EFFORT_LABELS, EFFORTS, LEVEL_LABELS, LEVELS } from "@/lib/bi-plus-labels";
import type { ImprovementAction } from "@/lib/bi-plus-schema";
import { formatAmountInput } from "@/lib/targets-format";
import { cn } from "@/lib/utils";

const field =
  "w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={cn("grid gap-1 text-[13px] font-medium", wide && "sm:col-span-2")}>
      {label}
      {children}
      {hint ? <span className="text-xs font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

const money = (value: string | undefined) => (value && Number(value) !== 0 ? formatAmountInput(value) : "");

/** Alta y edición de una acción del plan de mejora. Los importes se escriben en español: 12.000,50. */
export function ActionForm({ action, people }: { action?: ImprovementAction; people: { id: string; nombre: string }[] }) {
  const [state, formAction, pending] = useActionState<PlanActionState, FormData>(action ? updateActionAction : createActionAction, null);
  return (
    <form action={formAction} className="grid gap-4 sm:grid-cols-2">
      {action ? (
        <>
          <input type="hidden" name="id" value={action.id} />
          <input type="hidden" name="revision" value={action.revision} />
        </>
      ) : null}
      <Field label="Título" wide>
        <input name="titulo" required minLength={3} maxLength={200} defaultValue={action?.titulo} className={cn(field, "h-9")} />
      </Field>
      <Field label="Problema" hint="Qué ocurre, con la métrica o el hallazgo que lo muestra." wide>
        <textarea name="problema" required rows={3} maxLength={4000} defaultValue={action?.problema} className={cn(field, "py-2")} />
      </Field>
      <Field label="Hipótesis causal" hint="Lo que se cree que lo causa. Es una hipótesis, no un hecho." wide>
        <textarea name="hipotesis_causal" rows={2} maxLength={4000} defaultValue={action?.hipotesis_causal ?? ""} className={cn(field, "py-2")} />
      </Field>
      <Field label="Qué se va a hacer" wide>
        <textarea name="acciones" required rows={3} maxLength={4000} defaultValue={action?.acciones} className={cn(field, "py-2")} />
      </Field>
      <Field label="Beneficio bruto anual (€)" hint="Ahorro o ingreso adicional en un año completo.">
        <input name="beneficio_bruto_anual" inputMode="decimal" autoComplete="off" defaultValue={money(action?.beneficio_bruto_anual)} className={cn(field, "h-9 text-right tabular-nums")} />
      </Field>
      <Field label="Mes desde el que tiene efecto" hint="Para el primer año se cuentan los meses desde este hasta diciembre.">
        <select name="mes_inicio_efecto" defaultValue={action?.mes_inicio_efecto ?? 1} className={cn(field, "h-9")}>
          {MONTHS.map((month, index) => (
            <option key={month} value={index + 1}>
              {month}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Coste inicial (€)" hint="Se paga una sola vez.">
        <input name="coste_inicial" inputMode="decimal" autoComplete="off" defaultValue={money(action?.coste_inicial)} className={cn(field, "h-9 text-right tabular-nums")} />
      </Field>
      <Field label="Coste recurrente anual (€)">
        <input name="coste_recurrente_anual" inputMode="decimal" autoComplete="off" defaultValue={money(action?.coste_recurrente_anual)} className={cn(field, "h-9 text-right tabular-nums")} />
      </Field>
      <Field label="Grupo de solape" hint="Acciones con el mismo grupo comparten base de ahorro: la cartera no las suma.">
        <input name="grupo_solape" maxLength={60} defaultValue={action?.grupo_solape ?? ""} className={cn(field, "h-9")} />
      </Field>
      <Field label="Métrica de validación" hint="Cómo se comprobará que ha funcionado.">
        <input name="metrica_validacion" maxLength={2000} defaultValue={action?.metrica_validacion ?? ""} className={cn(field, "h-9")} />
      </Field>
      <Field label="Prioridad">
        <select name="prioridad" defaultValue={action?.prioridad ?? "media"} className={cn(field, "h-9")}>
          {LEVELS.map((level) => (
            <option key={level} value={level}>
              {LEVEL_LABELS[level]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Esfuerzo">
        <select name="esfuerzo" defaultValue={action?.esfuerzo ?? "medio"} className={cn(field, "h-9")}>
          {EFFORTS.map((effort) => (
            <option key={effort} value={effort}>
              {EFFORT_LABELS[effort]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Confianza en la cuantificación">
        <select name="confianza" defaultValue={action?.confianza ?? "media"} className={cn(field, "h-9")}>
          {LEVELS.map((level) => (
            <option key={level} value={level}>
              {LEVEL_LABELS[level]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Responsable">
        <select name="responsable_id" defaultValue={action?.responsable_id ?? ""} className={cn(field, "h-9")}>
          <option value="">Sin asignar</option>
          {people.map((person) => (
            <option key={person.id} value={person.id}>
              {person.nombre}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Vence">
        <input type="date" name="vence" defaultValue={action?.vence ?? ""} className={cn(field, "h-9")} />
      </Field>
      <Field label="Hallazgo de origen (número)" hint="Opcional: el número del hallazgo que motiva la acción.">
        <input name="hallazgo_id" inputMode="numeric" defaultValue={action?.hallazgo_id ?? ""} className={cn(field, "h-9")} />
      </Field>
      <Field label="Límites de la cuantificación" wide>
        <textarea name="limitaciones" rows={2} maxLength={2000} defaultValue={action?.limitaciones ?? ""} className={cn(field, "py-2")} />
      </Field>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : action ? "Guardar cambios" : "Crear acción"}
        </Button>
        <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
          {state?.message ?? ""}
        </span>
      </div>
    </form>
  );
}
