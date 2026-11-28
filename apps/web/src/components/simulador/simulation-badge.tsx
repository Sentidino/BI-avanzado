import { FlaskConical } from "lucide-react";

/** Etiqueta obligatoria en todo el módulo: lo que se ve aquí es una simulación, no un dato real. */
export function SimulationBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex w-fit items-center gap-1.5 rounded-full border border-amber-300/70 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200 ${className}`}>
      <FlaskConical aria-hidden className="size-3.5" />
      SIMULACIÓN — NO REAL
    </span>
  );
}
