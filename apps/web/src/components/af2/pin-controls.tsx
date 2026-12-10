"use client";

import { Pin, RefreshCw, X } from "lucide-react";
import { useActionState } from "react";

import { pinAnalysis, refreshPinnedAnalysis, removePinnedAnalysis, type AnalysisState } from "@/app/(app)/analisis-financiero/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function Status({ state }: { state: AnalysisState }) {
  return (
    <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
      {state?.message ?? ""}
    </span>
  );
}

/** «Añadir a mi panel»: fija el análisis de la empresa que se está mirando. */
export function PinAnalysisButton({ template, companyId }: { template: string; companyId: number }) {
  const [state, action, pending] = useActionState<AnalysisState, FormData>(pinAnalysis, null);
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-3">
      <input type="hidden" name="plantilla" value={template} />
      <input type="hidden" name="empresa" value={companyId} />
      <Status state={state} />
      <Button type="submit" size="sm" disabled={pending}>
        <Pin aria-hidden className="size-3.5" />
        {pending ? "Añadiendo…" : "Añadir a mi panel"}
      </Button>
    </form>
  );
}

/** Controles de una tarjeta fijada: recalcular con los datos de ahora y quitarla del panel. */
export function PinnedAnalysisControls({ id, title }: { id: string; title: string }) {
  const [refreshed, refresh, refreshing] = useActionState<AnalysisState, FormData>(refreshPinnedAnalysis, null);
  const [removed, remove, removing] = useActionState<AnalysisState, FormData>(removePinnedAnalysis, null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <form action={refresh}>
        <input type="hidden" name="id" value={id} />
        <Button type="submit" size="sm" variant="outline" disabled={refreshing || removing}>
          <RefreshCw aria-hidden className={cn("size-3.5", refreshing && "animate-spin motion-reduce:animate-none")} />
          {refreshing ? "Actualizando…" : "Actualizar"}
          <span className="sr-only"> {title}</span>
        </Button>
      </form>
      <form action={remove}>
        <input type="hidden" name="id" value={id} />
        <Button type="submit" size="sm" variant="ghost" disabled={refreshing || removing}>
          <X aria-hidden className="size-3.5" />
          {removing ? "Quitando…" : "Quitar"}
          <span className="sr-only"> {title} de Mi dashboard</span>
        </Button>
      </form>
      <Status state={removed?.ok === false ? removed : refreshed} />
    </div>
  );
}
