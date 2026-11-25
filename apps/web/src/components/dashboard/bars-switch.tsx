"use client";

import { createContext, useContext, useState } from "react";

import { cn } from "@/lib/utils";

type Option = { id: string; label: string };
const SwitchContext = createContext<{ value: string; set: (value: string) => void; options: Option[]; label: string } | null>(null);

/**
 * Una misma tarjeta vista de dos maneras (por categoría o por producto). Las dos vienen ya
 * calculadas del servidor: cambiar de una a otra no pide nada ni pasa por la IA.
 */
export function BarsSwitch({ options, label, views }: { options: Option[]; label: string; views: Record<string, React.ReactNode> }) {
  const [value, set] = useState(options[0]!.id);
  return <SwitchContext.Provider value={{ value, set, options, label }}>{views[value]}</SwitchContext.Provider>;
}

/** Botones del selector. Van en la cabecera de la tarjeta, junto a Gráfica y Tabla. */
export function SwitchButtons() {
  const context = useContext(SwitchContext);
  if (!context) return null;
  return (
    <div role="group" aria-label={context.label} className="flex rounded-lg border p-0.5">
      {context.options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={context.value === option.id}
          onClick={() => context.set(option.id)}
          className={cn(
            "inline-flex h-8 items-center rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
            context.value === option.id && "bg-secondary text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
