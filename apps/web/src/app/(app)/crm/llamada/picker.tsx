"use client";

import { useRef } from "react";

import { Button } from "@/components/ui/button";

export type PickerOption = { id: number; label: string };

/**
 * Selector de oportunidad. Al elegir una, carga su ficha; sin JavaScript, con el botón «Ver».
 * Las marcadas con ● están en «Acción de hoy».
 */
export function Picker({ options, selected }: { options: PickerOption[]; selected: number | null }) {
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} method="get" className="flex flex-wrap items-end gap-2">
      <label className="grid min-w-0 flex-1 gap-1 text-sm font-medium">
        Oportunidad
        <select
          name="op"
          defaultValue={selected ?? ""}
          onChange={() => form.current?.requestSubmit()}
          className="h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm font-normal outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <option value="" disabled>
            Elige una oportunidad…
          </option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="outline" size="sm" className="h-9">
        Ver
      </Button>
    </form>
  );
}
