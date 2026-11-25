"use client";

import { useActionState, useState } from "react";

import { changeActionStateAction, type PlanActionState } from "@/app/(app)/bi-plus/plan/actions";
import { Button } from "@/components/ui/button";
import { ACTION_STATE_LABELS, type ActionState } from "@/lib/bi-plus-labels";
import { cn } from "@/lib/utils";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Cambio de estado de una acción. Verificarla exige el resultado medido y su fecha: lo previsto y lo realizado no se mezclan. */
export function ActionStateForm({ id, revision, transitions }: { id: number; revision: number; transitions: ActionState[] }) {
  const [state, action, pending] = useActionState<PlanActionState, FormData>(changeActionStateAction, null);
  const [target, setTarget] = useState<ActionState | "">(transitions[0] ?? "");
  if (!transitions.length) return null;
  return (
    <section aria-labelledby="estado-accion" className="grid gap-3 rounded-xl border bg-card p-5">
      <h3 id="estado-accion" className="text-sm font-semibold">
        Cambiar el estado
      </h3>
      <form action={action} className="grid gap-3 sm:max-w-xl sm:grid-cols-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="revision" value={revision} />
        <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
          Pasar a
          <select name="estado" value={target} onChange={(event) => setTarget(event.target.value as ActionState)} className={field}>
            {transitions.map((item) => (
              <option key={item} value={item}>
                {ACTION_STATE_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        {target === "verificada" ? (
          <>
            <label className="grid gap-1 text-[13px] font-medium">
              Resultado medido (€)
              <input name="resultado_verificado" inputMode="decimal" autoComplete="off" className={cn(field, "text-right tabular-nums")} />
            </label>
            <label className="grid gap-1 text-[13px] font-medium">
              Fecha de verificación
              <input type="date" name="fecha_verificacion" className={field} />
            </label>
          </>
        ) : null}
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Guardando…" : "Guardar"}
          </Button>
          <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
            {state?.message ?? ""}
          </span>
        </div>
      </form>
    </section>
  );
}
