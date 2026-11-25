"use client";

import { useActionState } from "react";

import { changeFindingStateAction, type BiPlusActionState } from "@/app/(app)/bi-plus/actions";
import { Button } from "@/components/ui/button";
import { FINDING_STATUS_LABELS, type FindingStatus } from "@/lib/bi-plus-labels";
import { cn } from "@/lib/utils";

/** Cambio de estado de un hallazgo. Lleva la revisión que se leyó: si alguien lo cambió antes, el motor lo rechaza. */
export function FindingStateForm({ id, revision, transitions, closeWithoutReason }: { id: number; revision: number; transitions: FindingStatus[]; closeWithoutReason: boolean }) {
  const [state, action, pending] = useActionState<BiPlusActionState, FormData>(changeFindingStateAction, null);
  if (!transitions.length) return null;
  return (
    <section aria-labelledby="cambiar-estado" className="grid gap-3 rounded-xl border bg-card p-5">
      <h3 id="cambiar-estado" className="text-sm font-semibold">
        Cambiar el estado
      </h3>
      <form action={action} className="grid gap-3 sm:max-w-xl">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="revision" value={revision} />
        <label className="grid gap-1 text-[13px] font-medium">
          Pasar a
          <select
            name="estado"
            className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {transitions.map((item) => (
              <option key={item} value={item}>
                {FINDING_STATUS_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Motivo
          <textarea
            name="motivo"
            rows={3}
            maxLength={2000}
            className="w-full rounded-md border border-input bg-card px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <span className="text-xs font-normal text-muted-foreground">
            Obligatorio (10 letras como mínimo) para descartar
            {closeWithoutReason ? "" : " y para cerrar mientras el control siga detectándolo"}. Queda en la cronología.
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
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
