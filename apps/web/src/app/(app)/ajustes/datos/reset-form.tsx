"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { resetCopy, type ResetState } from "./actions";

/** Borrar la copia de Odoo y sincronizar de cero. Hay que escribir BORRAR para confirmarlo. */
export function ResetForm() {
  const [state, action, pending] = useActionState<ResetState, FormData>(resetCopy, null);
  return (
    <form action={action} className="grid gap-3">
      <label className="grid max-w-xs gap-1 text-[13px] font-medium">
        Escribe BORRAR para confirmar
        <input name="confirmacion" required autoComplete="off" className="h-9 rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="destructive" disabled={pending}>
          {pending ? "Borrando…" : "Borrar la copia de Odoo"}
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
