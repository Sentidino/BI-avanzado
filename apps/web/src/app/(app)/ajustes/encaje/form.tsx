"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { FitConfigInput } from "@/lib/crm-fit-check";

import { saveFitConfigAction, type FitResult } from "./actions";

const box = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export function FitForm({ initial }: { initial: FitConfigInput }) {
  const [value, setValue] = useState(initial);
  const [result, setResult] = useState<FitResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<FitConfigInput>) => setValue((current) => ({ ...current, ...patch }));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => setResult(await saveFitConfigAction(value)));
      }}
      className="grid max-w-3xl gap-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <label className="grid gap-1 text-sm font-medium">
        Sectores prioritarios
        <textarea value={value.sectores} onChange={(event) => set({ sectores: event.target.value })} rows={3} className={box} placeholder="Distribución, Alimentación, HORECA" />
        <span className="text-xs font-normal text-muted-foreground">Separados por comas o uno por línea. Se comparan sin tildes ni mayúsculas con el sector del contacto en Odoo o con el registrado en la app.</span>
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Zonas prioritarias
        <textarea value={value.zonas} onChange={(event) => set({ zonas: event.target.value })} rows={2} className={box} placeholder="A Coruña, Pontevedra" />
        <span className="text-xs font-normal text-muted-foreground">Provincia o país, como figuran en Odoo.</span>
      </label>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium">
          Plantilla mínima
          <input inputMode="numeric" value={value.plantilla_min} onChange={(event) => set({ plantilla_min: event.target.value })} className={box} placeholder="20" />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Plantilla máxima
          <input inputMode="numeric" value={value.plantilla_max} onChange={(event) => set({ plantilla_max: event.target.value })} className={box} placeholder="100" />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Vigencia del interés (días)
          <input inputMode="numeric" value={value.interes_dias} onChange={(event) => set({ interes_dias: event.target.value })} className={box} />
        </label>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar criterios"}
        </Button>
        <div role="status" aria-live="polite" className={`min-w-0 text-sm empty:hidden ${result && !result.ok ? "text-destructive" : ""}`}>
          {result ? (
            <>
              <p>{result.message}</p>
              {result.errores?.length ? (
                <ul className="list-disc pl-5">
                  {result.errores.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </form>
  );
}
