"use client";

import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { formatMonthYearShort } from "@/lib/format";
import type { LabEvent } from "@/lib/simulador-lab";
import { cn } from "@/lib/utils";

const field =
  "h-10 rounded-md border border-input bg-transparent px-3 text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Número con coma o con punto, como lo teclea quien escribe en español. */
export function parseNumber(raw: string): number | null {
  const value = Number(raw.trim().replace(",", "."));
  return raw.trim() !== "" && Number.isFinite(value) ? value : null;
}

type SliderProps = {
  label: string;
  hint: string;
  unit: string;
  value: number;
  /** Valor del plan: se marca en el deslizador y a él se vuelve con el botón. */
  planValue: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** Cómo se dice el valor en voz alta y en pantalla («+5 %», «45 días»). */
  describe?: (value: number) => string;
};

/**
 * Deslizador con casilla numérica al lado y la unidad a la vista. Con teclado: flechas (1 paso) y
 * Re Pág / Av Pág (10 pasos) en el deslizador, y se puede teclear el valor exacto.
 */
export function LeverSlider({ label, hint, unit, value, planValue, min, max, step, onChange, describe }: SliderProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const moved = value !== planValue;
  const markerAt = ((planValue - min) / (max - min)) * 100;
  const shown = draft ?? String(value).replace(".", ",");
  const spoken = describe ? describe(value) : `${value} ${unit}`;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={`${id}-range`} className="text-sm font-medium">
          {label}
          {moved ? <span aria-hidden className="ml-1.5 inline-block size-1.5 rounded-full bg-primary align-middle" /> : null}
        </label>
        {moved ? (
          <button
            type="button"
            onClick={() => onChange(planValue)}
            className="inline-flex items-center gap-1 rounded text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <RotateCcw aria-hidden className="size-3" />
            Volver al plan
          </button>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <input
            id={`${id}-range`}
            type="range"
            className="slider w-full"
            min={min}
            max={max}
            step={step}
            value={clamp(value, min, max)}
            aria-valuetext={spoken}
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setDraft(null);
              onChange(Number(event.target.value));
            }}
            onDoubleClick={() => onChange(planValue)}
          />
          {/* Marca del valor del plan sobre el propio deslizador. */}
          <span aria-hidden title="Valor del plan" className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded bg-foreground/50" style={{ left: `${clamp(markerAt, 0, 100)}%` }} />
        </div>
        <span className="relative w-28 shrink-0">
          <input
            type="text"
            inputMode="decimal"
            aria-label={`${label}: valor exacto en ${unit}`}
            className={cn(field, "tabular w-full pr-9 text-right")}
            value={shown}
            onChange={(event) => {
              setDraft(event.target.value);
              const parsed = parseNumber(event.target.value);
              if (parsed !== null) onChange(clamp(parsed, min, max));
            }}
            onBlur={() => setDraft(null)}
          />
          <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
            {unit}
          </span>
        </span>
      </div>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}

/** Mes del plan (1..horizonte) con su nombre. */
export function MonthSelect({ label, months, value, onChange }: { label: string; months: string[]; value: number; onChange: (month: number) => void }) {
  return (
    <select aria-label={label} className={cn(field, "tabular w-full")} value={value} onChange={(event) => onChange(Number(event.target.value))}>
      {months.map((month, index) => (
        <option key={month} value={index + 1}>
          {formatMonthYearShort(month)}
        </option>
      ))}
    </select>
  );
}

// ------------------------------------------------------------------------------------- sucesos

type Kind = LabEvent["tipo"];

const KIND_LABELS: Record<Kind, string> = {
  perdida_ventas: "Pierdo ventas",
  gasto_unico: "Gasto puntual",
  capex: "Compro algo (inversión)",
  prestamo: "Pido un préstamo",
  puesto_nuevo: "Contrato a alguien",
  baja_puesto: "Alguien se va",
};

export const EVENT_KINDS: Record<"equipo" | "sucesos", Kind[]> = {
  equipo: ["puesto_nuevo", "baja_puesto"],
  sucesos: ["perdida_ventas", "gasto_unico", "capex", "prestamo"],
};

export function describeEvent(event: LabEvent, months: string[], lines: { id: string; nombre: string }[], positions: { id: string; nombre: string }[]): string {
  const when = (month: number) => formatMonthYearShort(months[month - 1] ?? months[0] ?? "");
  const euros = (value: number) => `${value.toLocaleString("es-ES")} €`;
  switch (event.tipo) {
    case "perdida_ventas":
      return `Pierdo el ${event.pct.toLocaleString("es-ES")} % de ${event.linea ? `«${lines.find((l) => l.id === event.linea)?.nombre ?? "una línea"}»` : "las ventas"} desde ${when(event.desde_mes)}`;
    case "gasto_unico":
      return `${event.nombre || "Gasto puntual"}: ${euros(event.importe)} en ${when(event.mes)}`;
    case "capex":
      return `${event.nombre || "Inversión"}: ${euros(event.importe)} en ${when(event.mes)}, a ${event.vida_util_meses} meses de vida útil`;
    case "prestamo":
      return `${event.nombre || "Préstamo"}: ${euros(event.importe)} en ${when(event.mes)} al ${event.interes_pct.toLocaleString("es-ES")} %, ${event.plazo_meses} meses`;
    case "puesto_nuevo":
      return `${event.personas > 1 ? `${event.personas} personas` : "1 persona"} como ${event.nombre || "puesto nuevo"} desde ${when(event.mes)} (${euros(event.sueldo)} brutos al año)`;
    case "baja_puesto":
      return `Se va «${positions.find((p) => p.id === event.puesto)?.nombre ?? "un puesto"}» desde ${when(event.mes)}`;
  }
}

let counter = 0;
const nextId = () => `e${Date.now().toString(36)}${(counter++).toString(36)}`;

type EditorProps = {
  kinds: Kind[];
  events: LabEvent[];
  months: string[];
  lines: { id: string; nombre: string }[];
  positions: { id: string; nombre: string }[];
  max: number;
  onAdd: (event: LabEvent) => void;
  onRemove: (id: string) => void;
};

/** Lista de sucesos puntuales y formulario para añadir uno, con sus campos y sin tecnicismos. */
export function EventEditor({ kinds, events, months, lines, positions, max, onAdd, onRemove }: EditorProps) {
  const id = useId();
  const [kind, setKind] = useState<Kind>(kinds[0] as Kind);
  const [text, setText] = useState({ nombre: "", importe: "", pct: "50", personas: "1", interes: "5", plazo: "60", vida: "60" });
  const [line, setLine] = useState<string>("");
  const [position, setPosition] = useState<string>(positions[0]?.id ?? "");
  const [month, setMonth] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const shown = events.filter((e) => kinds.includes(e.tipo));
  const set = (patch: Partial<typeof text>) => setText((current) => ({ ...current, ...patch }));

  const add = () => {
    const amount = parseNumber(text.importe);
    const pct = parseNumber(text.pct);
    const need = (value: number | null, message: string) => {
      if (value === null || value <= 0) {
        setError(message);
        return false;
      }
      return true;
    };
    setError(null);
    if (events.length >= max) return setError(`Puedes probar hasta ${max} sucesos a la vez. Quita alguno para añadir otro.`);
    const base = { id: nextId() };
    if (kind === "perdida_ventas") {
      if (!need(pct, "Escribe qué porcentaje de ventas pierdes (de 1 a 100).") || (pct as number) > 100) return setError("Escribe qué porcentaje de ventas pierdes (de 1 a 100).");
      onAdd({ ...base, tipo: kind, linea: line || null, pct: pct as number, desde_mes: month });
    } else if (kind === "gasto_unico") {
      if (!need(amount, "Escribe el importe del gasto en euros.")) return;
      onAdd({ ...base, tipo: kind, nombre: text.nombre, importe: amount as number, mes: month });
    } else if (kind === "capex") {
      const life = parseNumber(text.vida);
      if (!need(amount, "Escribe lo que cuesta la inversión en euros.") || !need(life, "Escribe cuántos meses va a durar (vida útil).")) return;
      onAdd({ ...base, tipo: kind, nombre: text.nombre, importe: amount as number, mes: month, vida_util_meses: Math.round(life as number) });
    } else if (kind === "prestamo") {
      const rate = parseNumber(text.interes);
      const term = parseNumber(text.plazo);
      if (!need(amount, "Escribe el importe del préstamo en euros.") || rate === null || rate < 0 || !need(term, "Escribe en cuántos meses se devuelve.")) return setError((current) => current ?? "Revisa el interés: un número de 0 en adelante.");
      onAdd({ ...base, tipo: kind, nombre: text.nombre, importe: amount as number, mes: month, interes_pct: rate, plazo_meses: Math.round(term as number) });
    } else if (kind === "puesto_nuevo") {
      const people = parseNumber(text.personas);
      if (!need(amount, "Escribe el sueldo bruto anual de cada persona, en euros.") || !need(people, "Escribe cuántas personas.")) return;
      onAdd({ ...base, tipo: kind, nombre: text.nombre, personas: Math.round(people as number), sueldo: amount as number, mes: month });
    } else {
      if (!position) return setError("Este plan no tiene puestos de los que dar de baja.");
      onAdd({ ...base, tipo: "baja_puesto", puesto: position, mes: month });
    }
  };

  const labelled = (key: string, label: string, props: React.ComponentProps<"input">) => (
    <div className="grid gap-1">
      <label htmlFor={`${id}-${key}`} className="text-[13px] font-medium">
        {label}
      </label>
      <input id={`${id}-${key}`} className={field} {...props} />
    </div>
  );

  return (
    <div className="grid gap-3">
      {shown.length > 0 ? (
        <ul className="grid gap-1.5">
          {shown.map((event) => (
            <li key={event.id} className="flex items-start justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-[13px]">
              <span>{describeEvent(event, months, lines, positions)}</span>
              <button
                type="button"
                onClick={() => onRemove(event.id)}
                aria-label={`Quitar: ${describeEvent(event, months, lines, positions)}`}
                className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Trash2 aria-hidden className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <fieldset className="grid gap-3 rounded-lg border border-dashed p-3">
        <legend className="px-1 text-[13px] font-medium text-muted-foreground">Probar un suceso</legend>
        <div className="grid gap-1">
          <label htmlFor={`${id}-kind`} className="text-[13px] font-medium">
            ¿Qué pasa?
          </label>
          <select
            id={`${id}-kind`}
            className={field}
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as Kind);
              setError(null);
            }}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </div>
        {kind === "perdida_ventas" ? (
          <>
            <div className="grid gap-1">
              <label htmlFor={`${id}-line`} className="text-[13px] font-medium">
                ¿De qué?
              </label>
              <select id={`${id}-line`} className={field} value={line} onChange={(event) => setLine(event.target.value)}>
                <option value="">De todas las ventas</option>
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    Solo de «{l.nombre}»
                  </option>
                ))}
              </select>
            </div>
            {labelled("pct", "¿Qué porcentaje pierdes?", { inputMode: "decimal", value: text.pct, onChange: (e) => set({ pct: e.target.value }) })}
          </>
        ) : null}
        {kind === "gasto_unico" || kind === "capex" || kind === "prestamo" || kind === "puesto_nuevo"
          ? labelled("nombre", kind === "puesto_nuevo" ? "¿Qué puesto?" : "¿Cómo lo llamas?", { value: text.nombre, maxLength: 60, placeholder: kind === "capex" ? "Furgoneta" : kind === "prestamo" ? "Préstamo del banco" : kind === "puesto_nuevo" ? "Comercial" : "Reparación de la nave", onChange: (e) => set({ nombre: e.target.value }) })
          : null}
        {kind === "puesto_nuevo" ? labelled("personas", "¿Cuántas personas?", { inputMode: "numeric", value: text.personas, onChange: (e) => set({ personas: e.target.value }) }) : null}
        {kind !== "perdida_ventas" && kind !== "baja_puesto"
          ? labelled("importe", kind === "puesto_nuevo" ? "Sueldo bruto anual de cada persona (€)" : kind === "prestamo" ? "Importe del préstamo (€)" : "Importe (€)", { inputMode: "decimal", value: text.importe, placeholder: "30.000", onChange: (e) => set({ importe: e.target.value }) })
          : null}
        {kind === "capex" ? labelled("vida", "¿Cuántos meses dura? (vida útil)", { inputMode: "numeric", value: text.vida, onChange: (e) => set({ vida: e.target.value }) }) : null}
        {kind === "prestamo" ? (
          <>
            {labelled("interes", "Interés anual (%)", { inputMode: "decimal", value: text.interes, onChange: (e) => set({ interes: e.target.value }) })}
            {labelled("plazo", "Se devuelve en (meses)", { inputMode: "numeric", value: text.plazo, onChange: (e) => set({ plazo: e.target.value }) })}
          </>
        ) : null}
        {kind === "baja_puesto" ? (
          <div className="grid gap-1">
            <label htmlFor={`${id}-pos`} className="text-[13px] font-medium">
              ¿Qué puesto?
            </label>
            <select id={`${id}-pos`} className={field} value={position} onChange={(event) => setPosition(event.target.value)}>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nombre}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="grid gap-1">
          <span className="text-[13px] font-medium">{kind === "prestamo" ? "¿Cuándo lo recibes?" : kind === "baja_puesto" || kind === "perdida_ventas" || kind === "puesto_nuevo" ? "¿Desde cuándo?" : "¿Cuándo?"}</span>
          <MonthSelect label="Mes del suceso" months={months} value={month} onChange={setMonth} />
        </div>
        {error ? (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={add} className="w-fit">
          <Plus aria-hidden />
          Añadir al escenario
        </Button>
      </fieldset>
    </div>
  );
}
