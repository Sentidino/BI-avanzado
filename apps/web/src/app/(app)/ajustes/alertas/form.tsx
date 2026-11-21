"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { PRESETS } from "@/lib/periods";
import { cn } from "@/lib/utils";

import { addAlert, type AlertActionState } from "./actions";

const field =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function AlertForm({ groups }: { groups: { label: string; options: { id: string; nombre: string }[] }[] }) {
  const [state, action, pending] = useActionState<AlertActionState, FormData>(addAlert, null);
  // Campos controlados: si el aviso no vale, se conserva lo escrito para corregirlo.
  const [values, setValues] = useState({ nombre: "", metrica: groups[0]?.options[0]?.id ?? "", condicion: "menor", umbral: "", periodo: "mes" });
  const bind = (key: keyof typeof values) => ({
    name: key,
    value: values[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues((current) => ({ ...current, [key]: event.target.value })),
  });
  const forecast = values.metrica.startsWith("prevision:");
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <label className="grid gap-1 text-[13px] font-medium lg:col-span-2">
        Nombre
        <input {...bind("nombre")} required maxLength={120} placeholder="Tesorería prevista por debajo de 20.000 €" className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium lg:col-span-3">
        Qué se vigila
        <select {...bind("metrica")} className={field}>
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.nombre}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Avisar si
        <select {...bind("condicion")} className={field}>
          <option value="menor">baja de</option>
          <option value="mayor">supera</option>
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Umbral
        <input {...bind("umbral")} required inputMode="decimal" placeholder="20000" className={cn(field, "tabular")} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium lg:col-span-2">
        Periodo que se mira
        <select {...bind("periodo")} disabled={forecast} className={cn(field, "disabled:opacity-60")}>
          {PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
        {forecast ? <span className="font-normal text-muted-foreground">La previsión ya tiene su propio horizonte.</span> : null}
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-5">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Creando…" : "Crear aviso"}
        </Button>
        {state ? (
          <span role="status" className={cn("text-[13px]", state.ok ? "text-muted-foreground" : "font-medium text-destructive")}>
            {state.message}
          </span>
        ) : null}
      </div>
    </form>
  );
}
