"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { TERRITORIES, TERRITORY_LABELS, type Territory } from "@/lib/bi-plus-labels";
import { cn } from "@/lib/utils";

import { saveTaxSettingsAction, type TaxSettingsState } from "./actions";

const field =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const toValue = (value: boolean | null) => (value === null ? "" : value ? "si" : "no");

function TriState({ name, label, hint, value }: { name: string; label: string; hint: string; value: boolean | null }) {
  return (
    <label className="grid gap-1 text-[13px] font-medium">
      {label}
      <select name={name} defaultValue={toValue(value)} className={field}>
        <option value="">Sin indicar</option>
        <option value="si">Sí</option>
        <option value="no">No</option>
      </select>
      <span className="text-xs font-normal text-muted-foreground">{hint}</span>
    </label>
  );
}

export function TaxSettingsForm({ territorio, criterioCaja, sii, prorrata }: { territorio: Territory | null; criterioCaja: boolean | null; sii: boolean | null; prorrata: boolean | null }) {
  const [state, action, pending] = useActionState<TaxSettingsState, FormData>(saveTaxSettingsAction, null);
  return (
    <form action={action} className="grid gap-4 sm:max-w-xl">
      <label className="grid gap-1 text-[13px] font-medium">
        Territorio fiscal
        <select name="territorio" defaultValue={territorio ?? ""} className={field}>
          <option value="">Sin indicar</option>
          {TERRITORIES.map((item) => (
            <option key={item} value={item}>
              {TERRITORY_LABELS[item]}
            </option>
          ))}
        </select>
        <span className="text-xs font-normal text-muted-foreground">Sin territorio no se evalúa ninguna regla. Un cliente foral nunca recibe reglas estatales.</span>
      </label>
      <TriState name="criterio_caja" label="Criterio de caja del IVA" hint="Si no se sabe, déjalo sin indicar: no se supone." value={criterioCaja} />
      <TriState name="sii" label="Suministro Inmediato de Información (SII)" hint="Si no se sabe, déjalo sin indicar." value={sii} />
      <TriState name="prorrata" label="Prorrata del IVA" hint="Si no se sabe, déjalo sin indicar." value={prorrata} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
        <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
          {state?.message ?? ""}
        </span>
      </div>
    </form>
  );
}
