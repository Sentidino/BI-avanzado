"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { ResponseConfigInput } from "@/lib/crm-fit-check";

import { saveResponseConfigAction, type ResponseResult } from "./actions";

const box = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export function ResponseForm({ initial }: { initial: ResponseConfigInput }) {
  const [value, setValue] = useState(initial);
  const [result, setResult] = useState<ResponseResult | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<ResponseConfigInput>) => setValue((current) => ({ ...current, ...patch }));
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => setResult(await saveResponseConfigAction(value)));
      }}
      className="grid max-w-3xl gap-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium">
          Empieza la jornada (hora)
          <input inputMode="numeric" value={value.hora_inicio} onChange={(event) => set({ hora_inicio: event.target.value })} className={box} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Termina la jornada (hora)
          <input inputMode="numeric" value={value.hora_fin} onChange={(event) => set({ hora_fin: event.target.value })} className={box} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Objetivo general (minutos)
          <input inputMode="numeric" value={value.objetivo_min} onChange={(event) => set({ objetivo_min: event.target.value })} className={box} />
        </label>
      </div>
      <label className="grid gap-1 text-sm font-medium">
        Objetivo por canal (opcional)
        <textarea value={value.objetivos} onChange={(event) => set({ objetivos: event.target.value })} rows={4} className={box} placeholder={"Web: 60\nFeria: 480"} />
        <span className="text-xs font-normal text-muted-foreground">
          Una línea por canal, «Canal: minutos», con el nombre del origen como figura en Odoo. Los minutos son laborables: de lunes a viernes dentro de la jornada, en hora de Madrid.
        </span>
      </label>
      <div className="flex flex-wrap items-start gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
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
