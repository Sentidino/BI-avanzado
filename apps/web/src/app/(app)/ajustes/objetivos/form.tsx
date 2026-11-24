"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { saveTargetsAction, type TargetsState } from "./actions";

const MONTH_LABELS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

export function TargetsForm({
  year,
  months,
  people,
  initial,
}: {
  year: number;
  months: string[];
  people: { id: number; nombre: string }[];
  /** Valores iniciales ya en formato español, por clave «t:comercial:mes». */
  initial: Record<string, string>;
}) {
  const [state, action, pending] = useActionState<TargetsState, FormData>(saveTargetsAction, null);
  // Controlados: si el guardado falla por un importe mal escrito, no se pierde lo tecleado.
  const [values, setValues] = useState(initial);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="anio" value={year} />
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-[1100px] text-sm">
          <caption className="sr-only">Objetivos de contratación de {year}, sin IVA</caption>
          <thead>
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="sticky left-0 bg-card px-4 py-2.5 font-medium">Comercial</th>
              {months.map((month, index) => (
                <th key={month} scope="col" className="px-1.5 py-2.5 text-right font-medium">
                  {MONTH_LABELS[index]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr key={person.id} className={cn("border-b last:border-0", person.id === 0 && "bg-muted/40")}>
                <th scope="row" className="sticky left-0 bg-inherit px-4 py-1.5 text-left font-medium whitespace-nowrap">
                  {person.nombre}
                </th>
                {months.map((month, index) => {
                  const key = `t:${person.id}:${month}`;
                  return (
                    <td key={month} className="px-1 py-1">
                      <input
                        name={key}
                        inputMode="decimal"
                        autoComplete="off"
                        aria-label={`${person.nombre}, ${MONTH_LABELS[index]} ${year}`}
                        value={values[key] ?? ""}
                        onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                        className="tabular h-8 w-[5.5rem] rounded-md border border-input bg-transparent px-2 text-right text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : `Guardar objetivos de ${year}`}
        </Button>
        {state ? (
          <p role="status" className={cn("text-sm", state.ok ? "text-muted-foreground" : "text-destructive")}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
