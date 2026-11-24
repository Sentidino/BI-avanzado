import Link from "next/link";

import { formatEuros, formatInteger, formatPercent } from "@/lib/format";
import { PRESETS, type PresetId } from "@/lib/periods";
import { cn } from "@/lib/utils";

export const NOT_EVALUABLE = "No evaluable";

/** Importe o «No evaluable». Los importes llegan como texto y solo aquí pasan a número. */
export function money(value: string | null | undefined): string {
  return value === null || value === undefined ? NOT_EVALUABLE : formatEuros(value);
}

/** Tanto por uno («0.9167») como porcentaje, o «No evaluable». */
export function percent(value: string | null | undefined): string {
  return value === null || value === undefined ? NOT_EVALUABLE : formatPercent(Number(value) * 100);
}

export function count(value: number): string {
  return formatInteger(value);
}

/** «1 oportunidad», «3 oportunidades». */
export function many(value: number, one: string, other: string): string {
  return `${formatInteger(value)} ${value === 1 ? one : other}`;
}

export function Tile({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: "warn" | "good" }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "tabular mt-1 text-xl font-semibold tracking-tight",
          value === NOT_EVALUABLE && "text-base font-medium text-muted-foreground",
          tone === "warn" && "text-destructive",
        )}
      >
        {value}
      </dd>
      {note ? <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

/** Selector de periodo para las páginas del CRM. */
export function PeriodLinks({ path, current }: { path: string; current: PresetId }) {
  return (
    <nav aria-label="Periodo" className="flex flex-wrap gap-1">
      {PRESETS.map((preset) => (
        <Link
          key={preset.id}
          href={`${path}?periodo=${preset.id}`}
          aria-current={preset.id === current ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 text-sm",
            preset.id === current ? "bg-secondary font-medium text-secondary-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {preset.label}
        </Link>
      ))}
    </nav>
  );
}

export function isPreset(value: unknown): value is PresetId {
  return PRESETS.some((preset) => preset.id === value);
}
