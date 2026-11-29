"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { saveSettings, type SettingsState } from "./actions";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function SettingsForm({ initial }: { initial: { margen_minimo_pct: string; retraso_dias: number; sobrecoste_pct: string } }) {
  const [state, action, pending] = useActionState<SettingsState, FormData>(saveSettings, null);
  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="grid gap-1 text-[13px] font-medium">
          Margen mínimo (%)
          <input name="margen_minimo_pct" required inputMode="decimal" defaultValue={Number(initial.margen_minimo_pct)} className={field} />
          <span className="font-normal text-muted-foreground">Alerta si el margen real baja de aquí. Negativo, siempre crítica.</span>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Retraso tolerado (días)
          <input name="retraso_dias" required inputMode="numeric" defaultValue={initial.retraso_dias} className={field} />
          <span className="font-normal text-muted-foreground">Alerta si pasa de su fecha de fin sin terminar. Crítica al doble.</span>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Sobrecoste tolerado (%)
          <input name="sobrecoste_pct" required inputMode="decimal" defaultValue={Number(initial.sobrecoste_pct)} className={field} />
          <span className="font-normal text-muted-foreground">Alerta si el coste real supera al presupuestado, o las horas a las asignadas. Crítica al doble.</span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar umbrales"}
        </Button>
        {state ? (
          <p role="status" className={cn("text-sm", state.ok ? "text-foreground" : "text-destructive")}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
