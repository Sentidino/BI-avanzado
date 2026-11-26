"use client";

import { useActionState } from "react";

import { cancelAdjustmentAction, createAdjustmentAction, type FiscalActionState } from "@/app/(app)/bi-plus/fiscalidad/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Status({ state }: { state: FiscalActionState }) {
  return (
    <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
      {state?.message ?? ""}
    </span>
  );
}

/** Ajuste de la base o pago a cuenta. El soporte es obligatorio: sin él no hay ajuste. */
export function AdjustmentForm({ empresa, ejercicio }: { empresa: number; ejercicio: number }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(createAdjustmentAction, null);
  return (
    <form action={action} aria-label="Registrar un ajuste o un pago a cuenta" className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="empresa" value={empresa} />
      <input type="hidden" name="ejercicio" value={ejercicio} />
      <label className="grid gap-1 text-[13px] font-medium">
        Tipo
        <select name="tipo" defaultValue="ajuste_base" className={field}>
          <option value="ajuste_base">Ajuste a la base imponible</option>
          <option value="pago_a_cuenta">Pago a cuenta (pago fraccionado o retención soportada)</option>
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Importe
        <input name="importe" required inputMode="decimal" placeholder="2.000,00" className={cn(field, "text-right tabular-nums")} />
        <span className="text-xs font-normal text-muted-foreground">En euros. Un ajuste que reduce la base va en negativo; un pago a cuenta, siempre en positivo.</span>
      </label>
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
        Concepto
        <input name="concepto" required maxLength={200} className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
        Soporte
        <textarea name="soporte" required minLength={10} maxLength={4000} rows={2} className={cn(field, "h-auto py-2")} />
        <span className="text-xs font-normal text-muted-foreground">Qué documento o criterio lo justifica (resolución, certificado, papel de trabajo del asesor). Sin soporte no hay ajuste.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Registrar"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function CancelAdjustment({ id }: { id: number }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(cancelAdjustmentAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="grid gap-1 text-xs font-medium">
        Motivo de la anulación
        <input name="motivo" required minLength={10} maxLength={2000} className={cn(field, "w-64")} />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Anulando…" : "Anular"}
      </Button>
      <Status state={state} />
    </form>
  );
}
