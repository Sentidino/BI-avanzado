"use client";

import { useActionState } from "react";

import { cancelOverrideAction, createOverrideAction, type FiscalActionState } from "@/app/(app)/bi-plus/fiscalidad/actions";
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

/** Ajuste manual de un parámetro del catálogo, o alta de uno propio del cliente (`cliente.…`). */
export function OverrideForm({ empresa, empresaNombre, parametros }: { empresa: number; empresaNombre: string; parametros: { id: string; nombre: string }[] }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(createOverrideAction, null);
  return (
    <form action={action} aria-label="Ajuste manual de un parámetro" className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
        Parámetro
        <input name="parametro" required list="parametros-conocidos" pattern="[a-z][a-z0-9_]*(\.[a-z0-9_]+)+" className={field} />
        <datalist id="parametros-conocidos">
          {parametros.map((item) => (
            <option key={item.id} value={item.id}>
              {item.nombre}
            </option>
          ))}
        </datalist>
        <span className="text-xs font-normal text-muted-foreground">Uno del catálogo (por ejemplo, iva.tipo_general) o uno propio que empiece por «cliente.» (por ejemplo, cliente.prorrata_provisional).</span>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Valor
        <input name="valor" required inputMode="decimal" placeholder="21,5" className={cn(field, "text-right tabular-nums")} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Se aplica a
        <select name="empresa" defaultValue={empresa} className={field}>
          <option value={empresa}>Solo {empresaNombre}</option>
          <option value="">Todas las empresas</option>
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Vigente desde
        <input name="vigente_desde" type="date" required className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Vigente hasta (opcional)
        <input name="vigente_hasta" type="date" className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Nombre (solo si es propio)
        <input name="nombre" maxLength={200} className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Unidad (solo si es propio)
        <select name="unidad" defaultValue="" className={field}>
          <option value="">No aplica</option>
          <option value="porcentaje">Porcentaje</option>
          <option value="moneda">Importe</option>
          <option value="dias">Días</option>
          <option value="unidades">Unidades</option>
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
        Motivo
        <textarea name="motivo" required minLength={10} maxLength={2000} rows={2} className={cn(field, "h-auto py-2")} />
        <span className="text-xs font-normal text-muted-foreground">Por qué este cliente usa un valor distinto y quién lo ha confirmado. Queda registrado con tu nombre.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar ajuste"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function CancelOverride({ id }: { id: number }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(cancelOverrideAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Anulando…" : "Anular"}
      </Button>
      <Status state={state} />
    </form>
  );
}
