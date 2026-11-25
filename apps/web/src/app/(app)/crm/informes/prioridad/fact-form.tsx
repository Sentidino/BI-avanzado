"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";

import { saveAccountFactAction } from "./actions";

const box = "h-9 w-full min-w-0 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export type FactOption = { id: number; label: string; plantilla: string; sector: string; zona: string };

/** Plantilla, sector y zona de una cuenta, cuando Odoo no los tiene. */
export function FactForm({ options }: { options: FactOption[] }) {
  const [selected, setSelected] = useState<number | "">("");
  const [fact, setFact] = useState({ plantilla: "", sector: "", zona: "" });
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  function choose(value: string) {
    const option = options.find((item) => item.id === Number(value));
    setSelected(option ? option.id : "");
    setFact({ plantilla: option?.plantilla ?? "", sector: option?.sector ?? "", zona: option?.zona ?? "" });
    setMessage(null);
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (selected === "") return;
        start(async () => {
          const result = await saveAccountFactAction(selected, fact);
          setMessage({ ok: result.ok, text: result.message });
        });
      }}
      className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end"
    >
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Cuenta
        <select value={selected} onChange={(event) => choose(event.target.value)} className={box} required>
          <option value="" disabled>
            Elige una cuenta…
          </option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Plantilla
        <input inputMode="numeric" value={fact.plantilla} onChange={(event) => setFact({ ...fact, plantilla: event.target.value })} className={box} placeholder="50" />
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Sector
        <input value={fact.sector} onChange={(event) => setFact({ ...fact, sector: event.target.value })} maxLength={120} className={box} />
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Zona
        <input value={fact.zona} onChange={(event) => setFact({ ...fact, zona: event.target.value })} maxLength={120} className={box} />
      </label>
      <Button type="submit" size="sm" className="h-9" disabled={pending || selected === ""}>
        {pending ? "Guardando…" : "Guardar datos"}
      </Button>
      <p role="status" aria-live="polite" className={`text-sm empty:hidden sm:col-span-5 ${message && !message.ok ? "text-destructive" : ""}`}>
        {message?.text}
      </p>
    </form>
  );
}
