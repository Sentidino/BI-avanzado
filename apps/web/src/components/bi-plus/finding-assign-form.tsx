"use client";

import { useActionState } from "react";

import { assignFindingAction, type BiPlusActionState } from "@/app/(app)/bi-plus/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const field =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Responsable y vencimiento de un hallazgo. Lleva la revisión que se leyó: si cambió antes, el motor lo rechaza. */
export function FindingAssignForm({
  id,
  revision,
  people,
  owner,
  due,
}: {
  id: number;
  revision: number;
  people: { id: string; nombre: string }[];
  owner: string | null;
  due: string | null;
}) {
  const [state, action, pending] = useActionState<BiPlusActionState, FormData>(assignFindingAction, null);
  return (
    <section aria-labelledby="asignar" className="grid gap-3 rounded-xl border bg-card p-5">
      <h3 id="asignar" className="text-sm font-semibold">
        Responsable y vencimiento
      </h3>
      <form action={action} className="grid gap-3 sm:max-w-xl sm:grid-cols-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="revision" value={revision} />
        <label className="grid gap-1 text-[13px] font-medium">
          Responsable
          <select name="responsable" defaultValue={owner ?? ""} className={field}>
            <option value="">Sin asignar</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Vence
          <input type="date" name="vence" defaultValue={due ?? ""} className={field} />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" size="sm" disabled={pending}>
            {pending ? "Guardando…" : "Guardar asignación"}
          </Button>
          <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
            {state?.message ?? ""}
          </span>
        </div>
      </form>
    </section>
  );
}
