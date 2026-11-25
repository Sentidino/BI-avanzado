"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { savePrefAction } from "./actions";

const box = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export type PrefOption = { id: number; label: string; noContactar: boolean; canal: string };

/** Petición de no contacto y canal permitido de una oportunidad. */
export function PrefForm({ options }: { options: PrefOption[] }) {
  const [selected, setSelected] = useState<number | "">("");
  const [noContactar, setNoContactar] = useState(false);
  const [canal, setCanal] = useState("cualquiera");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function choose(value: string) {
    const option = options.find((item) => item.id === Number(value));
    setSelected(option ? option.id : "");
    setNoContactar(option?.noContactar ?? false);
    setCanal(option?.canal ?? "cualquiera");
    setMessage(null);
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (selected === "") return;
        start(async () => {
          const result = await savePrefAction(selected, noContactar, canal);
          setMessage({ ok: result.ok, text: result.message });
        });
      }}
      className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end"
    >
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Oportunidad
        <select value={selected} onChange={(event) => choose(event.target.value)} className={box} required>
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
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Canal permitido
        <select value={canal} onChange={(event) => setCanal(event.target.value)} className={box}>
          <option value="cualquiera">Cualquiera</option>
          <option value="correo">Solo correo</option>
          <option value="telefono">Solo teléfono</option>
        </select>
      </label>
      <Button type="submit" size="sm" className="h-9" disabled={pending || selected === ""}>
        {pending ? "Guardando…" : "Guardar preferencia"}
      </Button>
      <label className="flex items-start gap-2 text-sm sm:col-span-3">
        <input type="checkbox" checked={noContactar} onChange={(event) => setNoContactar(event.target.checked)} className="mt-0.5 size-4" />
        El cliente ha pedido que no se le contacte: suprimir los recordatorios de esta oportunidad.
      </label>
      <p role="status" aria-live="polite" className={`text-sm empty:hidden sm:col-span-3 ${message && !message.ok ? "text-destructive" : ""}`}>
        {message?.text}
      </p>
    </form>
  );
}
