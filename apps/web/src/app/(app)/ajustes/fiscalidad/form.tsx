"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { TERRITORIES, TERRITORY_LABELS } from "@/lib/bi-plus-labels";
import type { TaxProfile } from "@/lib/bi-plus-schema";
import { cn } from "@/lib/utils";

import { saveTaxProfileAction, type TaxSettingsState } from "./actions";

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

export function TaxProfileForm({ empresa, nombre, perfil }: { empresa: number; nombre: string; perfil: TaxProfile | null }) {
  const [state, action, pending] = useActionState<TaxSettingsState, FormData>(saveTaxProfileAction, null);
  return (
    <form action={action} aria-label={`Perfil fiscal de ${nombre}`} className="grid gap-4 sm:max-w-xl">
      <input type="hidden" name="empresa" value={empresa} />
      <label className="grid gap-1 text-[13px] font-medium">
        Vigente desde
        <input name="vigente_desde" type="date" required defaultValue={perfil?.vigente_desde ?? ""} className={field} />
        <span className="text-xs font-normal text-muted-foreground">
          Desde qué fecha se aplica. Con la misma fecha se corrige el perfil; con otra se añade uno nuevo y el anterior queda en el historial. Las facturas se evalúan con el perfil vigente en su fecha.
        </span>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Territorio fiscal
        <select name="territorio" defaultValue={perfil?.territorio ?? ""} className={field}>
          <option value="">Sin indicar</option>
          {TERRITORIES.map((item) => (
            <option key={item} value={item}>
              {TERRITORY_LABELS[item]}
            </option>
          ))}
        </select>
        <span className="text-xs font-normal text-muted-foreground">Sin territorio no se evalúa ninguna regla. Una empresa foral nunca recibe reglas estatales.</span>
      </label>
      <TriState name="criterio_caja" label="Criterio de caja del IVA" hint="Si no se sabe, déjalo sin indicar: no se supone." value={perfil?.criterio_caja ?? null} />
      <TriState name="sii" label="Suministro Inmediato de Información (SII)" hint="Si no se sabe, déjalo sin indicar." value={perfil?.sii ?? null} />
      <TriState name="prorrata" label="Prorrata del IVA" hint="Si no se sabe, déjalo sin indicar." value={perfil?.prorrata ?? null} />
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
