"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { saveBudget, type BudgetState } from "./actions";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type Initial = { ingresos: string; personal: string; compras: string; otros: string; horas: string };

export function BudgetForm({ projectKey, initial }: { projectKey: string; initial: Initial }) {
  const [state, action, pending] = useActionState<BudgetState, FormData>(saveBudget.bind(null, projectKey), null);
  const input = (name: keyof Initial, label: string, hint: string) => (
    <label className="grid gap-1 text-[13px] font-medium">
      {label}
      <input name={name} inputMode="decimal" defaultValue={initial[name]} className={field} />
      <span className="font-normal text-muted-foreground">{hint}</span>
    </label>
  );
  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {input("ingresos", "Ingresos previstos (€)", "Lo que se espera facturar, sin impuestos.")}
        {input("personal", "Coste de personal (€)", "Horas del equipo valoradas a su coste.")}
        {input("compras", "Compras y subcontratas (€)", "Proveedores y trabajos subcontratados.")}
        {input("otros", "Otros gastos (€)", "Viajes, licencias y demás.")}
        {input("horas", "Horas previstas (opcional)", "Para vigilar las horas imputadas.")}
        <label className="grid gap-1 text-[13px] font-medium">
          Motivo del cambio (opcional)
          <input name="motivo" maxLength={500} className={cn(field, "tabular-nums")} />
          <span className="font-normal text-muted-foreground">Queda en el historial de versiones.</span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar como versión nueva"}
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
