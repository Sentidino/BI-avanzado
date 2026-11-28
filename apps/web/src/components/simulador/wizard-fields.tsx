"use client";

import { BookOpen, Database, Pencil, Sparkles } from "lucide-react";
import { useId, useState } from "react";

import { formatMonthYearShort } from "@/lib/format";
import { ORIGIN_LABELS, parsePercent, percentInput, termOf, type Origin } from "@/lib/simulador-wizard";
import { formatAmountInput, parseAmount } from "@/lib/targets-format";
import { cn } from "@/lib/utils";

export const inputClass =
  "h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-destructive";

/** Real en tinta normal, tecleado con un punto de acento y sugerido en cursiva con su icono. */
export function OriginBadge({ origin }: { origin: Origin }) {
  const Icon = origin === "odoo" ? Database : origin === "sugerido" ? Sparkles : Pencil;
  return (
    <span
      title={origin === "odoo" ? "Viene de tus datos reales en Odoo" : origin === "sugerido" ? "Un valor sugerido: confírmalo o cámbialo" : "Lo has escrito tú"}
      className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium", origin === "odoo" && "text-foreground", origin === "usuario" && "border-primary/40 text-primary", origin === "sugerido" && "italic text-muted-foreground")}
    >
      <Icon aria-hidden className="size-3" />
      {ORIGIN_LABELS[origin]}
    </span>
  );
}

export function OriginLegend() {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span>Cada cifra dice de dónde viene:</span>
      <OriginBadge origin="odoo" />
      <OriginBadge origin="usuario" />
      <OriginBadge origin="sugerido" />
    </p>
  );
}

/** «¿Qué es esto?»: el término del glosario con su ejemplo, accesible con teclado y sin salir del campo. */
export function TermHelp({ id }: { id: string }) {
  const entry = termOf(id);
  if (!entry) return null;
  return (
    <details className="group text-[13px]">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <BookOpen aria-hidden className="size-3.5" />
        ¿Qué es {entry.term.toLowerCase()}?
      </summary>
      <div className="mt-1.5 grid gap-1 rounded-lg bg-muted/50 px-3 py-2 text-muted-foreground">
        <p>{entry.meaning}</p>
        <p>
          <span className="font-medium text-foreground">Ejemplo con números redondos: </span>
          {entry.example}
        </p>
      </div>
    </details>
  );
}

type FieldShellProps = {
  label: string;
  hint?: React.ReactNode;
  error?: string | null;
  origin?: Origin;
  term?: string;
  children: (ids: { id: string; describedBy: string; invalid: boolean }) => React.ReactNode;
  className?: string;
};

/** Etiqueta, campo, ayuda y error juntos: el error sale junto al campo, nunca en un aviso genérico. */
export function Field({ label, hint, error, origin, term, children, className }: FieldShellProps) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ");
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {origin ? <OriginBadge origin={origin} /> : null}
      </div>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      {term ? <TermHelp id={term} /> : null}
    </div>
  );
}

type Common = { label: string; hint?: React.ReactNode; origin?: Origin; term?: string; className?: string };

/** Texto libre (nombres, proveedor). */
export function TextField({ label, value, onChange, placeholder, maxLength = 80, list, ...common }: Common & { value: string; onChange: (value: string) => void; placeholder?: string; maxLength?: number; list?: string }) {
  return (
    <Field label={label} {...common}>
      {({ id, describedBy, invalid }) => <input id={id} type="text" className={inputClass} value={value} maxLength={maxLength} placeholder={placeholder} list={list} aria-describedby={describedBy || undefined} aria-invalid={invalid} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  );
}

/**
 * Importe en euros en formato español («1.234,56»). Lo que se escribe se queda como se escribe
 * mientras se edita; al motor solo llega texto decimal válido («1234.56»), nunca un `float`.
 */
export function AmountField({ label, value, onChange, optional = false, unit = "€", ...common }: Common & { value: string | undefined; onChange: (value: string | undefined) => void; optional?: boolean; unit?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Field label={label} error={error} {...common}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={id}
            type="text"
            inputMode="decimal"
            className={cn(inputClass, "pr-9 text-right tabular-nums")}
            value={draft ?? formatAmountInput(value ?? null)}
            aria-describedby={describedBy || undefined}
            aria-invalid={invalid}
            placeholder={optional ? "Sin indicar" : "0"}
            onChange={(event) => {
              setDraft(event.target.value);
              const parsed = parseAmount(event.target.value);
              if (!parsed.ok) return setError(parsed.error);
              setError(null);
              onChange(parsed.value === null ? (optional ? undefined : "0.00") : parsed.value);
            }}
            onBlur={() => {
              if (!error) setDraft(null);
            }}
          />
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
            {unit}
          </span>
        </div>
      )}
    </Field>
  );
}

/** Porcentaje o número con decimales («12,5»). Llega al motor como texto decimal. */
export function PercentField({ label, value, onChange, optional = false, unit = "%", ...common }: Common & { value: string | undefined; onChange: (value: string | undefined) => void; optional?: boolean; unit?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Field label={label} error={error} {...common}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={id}
            type="text"
            inputMode="decimal"
            className={cn(inputClass, "pr-12 text-right tabular-nums")}
            value={draft ?? percentInput(value)}
            aria-describedby={describedBy || undefined}
            aria-invalid={invalid}
            placeholder={optional ? "Sin indicar" : "0"}
            onChange={(event) => {
              setDraft(event.target.value);
              const parsed = parsePercent(event.target.value);
              if (!parsed.ok) return setError(parsed.error);
              setError(null);
              onChange(parsed.value === null ? (optional ? undefined : "0") : parsed.value);
            }}
            onBlur={() => {
              if (!error) setDraft(null);
            }}
          />
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
            {unit}
          </span>
        </div>
      )}
    </Field>
  );
}

/** Número entero (personas, meses de vida útil…). */
export function CountField({ label, value, onChange, min = 1, optional = false, unit, ...common }: Common & { value: number | undefined; onChange: (value: number | undefined) => void; min?: number; optional?: boolean; unit?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <Field label={label} error={error} {...common}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={id}
            type="text"
            inputMode="numeric"
            className={cn(inputClass, "text-right tabular-nums", unit && "pr-16")}
            value={draft ?? (value === undefined ? "" : String(value))}
            aria-describedby={describedBy || undefined}
            aria-invalid={invalid}
            placeholder={optional ? "Sin indicar" : undefined}
            onChange={(event) => {
              setDraft(event.target.value);
              const text = event.target.value.trim();
              if (text === "") {
                setError(optional ? null : `Escribe un número entero de ${min} en adelante.`);
                if (optional) onChange(undefined);
                return;
              }
              if (!/^\d{1,6}$/.test(text) || Number(text) < min) return setError(`Escribe un número entero de ${min} en adelante.`);
              setError(null);
              onChange(Number(text));
            }}
            onBlur={() => {
              if (!error) setDraft(null);
            }}
          />
          {unit ? (
            <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
              {unit}
            </span>
          ) : null}
        </div>
      )}
    </Field>
  );
}

/** Lista cerrada (método, pagas, mes). */
export function SelectField<T extends string | number>({ label, value, onChange, options, ...common }: Common & { value: T; onChange: (value: T) => void; options: { value: T; label: string }[] }) {
  return (
    <Field label={label} {...common}>
      {({ id, describedBy }) => (
        <select id={id} className={inputClass} value={String(value)} aria-describedby={describedBy || undefined} onChange={(event) => onChange((typeof value === "number" ? Number(event.target.value) : event.target.value) as T)}>
          {options.map((option) => (
            <option key={String(option.value)} value={String(option.value)}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Meses del plan (1..horizonte) con su nombre, para «desde cuándo» y «en qué mes». */
export function monthOptions(months: string[]): { value: number; label: string }[] {
  return months.map((month, index) => ({ value: index + 1, label: formatMonthYearShort(month) }));
}
