"use client";

import { useActionState, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { removeMetric, saveMetric, type MetricActionState } from "./actions";

export type Option = { id: string; nombre: string };
export type NumericOption = { id: number; nombre: string };

const field =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Result({ state }: { state: MetricActionState }) {
  if (!state) return null;
  return (
    <span role="status" className={cn("text-[13px]", state.ok ? "text-muted-foreground" : "font-medium text-destructive")}>
      {state.message}
    </span>
  );
}

const slugify = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[_0-9]+|_+$/g, "")
    .slice(0, 60);

export function MetricForm({ metrics, accounts, journals }: { metrics: Option[]; accounts: NumericOption[]; journals: NumericOption[] }) {
  const [state, action, pending] = useActionState<MetricActionState, FormData>(saveMetric, null);
  const [kind, setKind] = useState<"formula" | "filtrada">("formula");
  const [name, setName] = useState("");
  const [id, setId] = useState("");
  const [touched, setTouched] = useState(false);
  // Campos controlados: React vacía un formulario tras enviarlo, y si el motor rechaza la
  // definición hay que conservar lo escrito para corregirlo.
  const [values, setValues] = useState({ categoria: "resultados", unidad: "moneda", sentido: "sube_bueno", descripcion: "", expresion: "", metrica: metrics[0]?.id ?? "" });
  const [picked, setPicked] = useState<{ cuenta: string[]; diario: string[] }>({ cuenta: [], diario: [] });
  const bind = (key: keyof typeof values) => ({
    name: key,
    value: values[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setValues((current) => ({ ...current, [key]: event.target.value })),
  });
  const multi = (key: "cuenta" | "diario") => ({
    name: key,
    multiple: true,
    value: picked[key],
    onChange: (event: React.ChangeEvent<HTMLSelectElement>) => {
      const selected = [...event.target.selectedOptions].map((option) => option.value);
      setPicked((current) => ({ ...current, [key]: selected }));
    },
  });
  const formula = useRef<HTMLTextAreaElement>(null);
  /** Inserta el identificador de una métrica donde está el cursor. */
  const insert = (metric: string) => {
    const node = formula.current;
    if (!node) return;
    const start = node.selectionStart ?? node.value.length;
    const end = node.selectionEnd ?? start;
    setValues((current) => ({ ...current, expresion: `${current.expresion.slice(0, start)}${metric}${current.expresion.slice(end)}` }));
    node.focus();
  };
  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1 text-[13px] font-medium">
          Nombre
          <input
            name="nombre"
            required
            maxLength={80}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (!touched) setId(slugify(event.target.value));
            }}
            className={field}
          />
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Identificador
          <input
            name="id"
            required
            maxLength={60}
            pattern="[a-z][a-z0-9_]{1,59}"
            value={id}
            onChange={(event) => {
              setTouched(true);
              setId(event.target.value);
            }}
            className={cn(field, "tabular")}
          />
          <span className="font-normal text-muted-foreground">Guardar con uno que ya existe lo sustituye.</span>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Área
          <select {...bind("categoria")} className={field}>
            <option value="resultados">Resultados</option>
            <option value="tesoreria">Tesorería</option>
            <option value="circulante">Circulante</option>
            <option value="ventas">Ventas</option>
            <option value="compras">Compras</option>
            <option value="comercial">Comercial</option>
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Se mide en
          <select {...bind("unidad")} className={field}>
            <option value="moneda">Euros</option>
            <option value="porcentaje">Porcentaje</option>
            <option value="dias">Días</option>
            <option value="unidades">Unidades</option>
            <option value="veces">Veces</option>
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Cuando sube
          <select {...bind("sentido")} className={field}>
            <option value="sube_bueno">Es buena señal</option>
            <option value="sube_malo">Es mala señal</option>
            <option value="neutro">Ni buena ni mala</option>
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Descripción
          <input {...bind("descripcion")} maxLength={300} className={field} />
        </label>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-[13px] font-medium">Cómo se calcula</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="tipo" value="formula" checked={kind === "formula"} onChange={() => setKind("formula")} className="size-4 accent-[var(--primary)]" />
            Con una fórmula entre métricas
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="tipo" value="filtrada" checked={kind === "filtrada"} onChange={() => setKind("filtrada")} className="size-4 accent-[var(--primary)]" />
            Una métrica, solo de unas cuentas o diarios
          </label>
        </div>
      </fieldset>

      {kind === "formula" ? (
        <div className="grid gap-2">
          <label className="grid gap-1 text-[13px] font-medium">
            Fórmula
            <textarea
              ref={formula}
              {...bind("expresion")}
              required
              rows={2}
              maxLength={300}
              spellCheck={false}
              placeholder="gastos_personal / ingresos * 100"
              className={cn(field, "tabular h-auto py-2 font-mono text-[13px]")}
            />
            <span className="font-normal text-muted-foreground">
              Sumas, restas, multiplicaciones, divisiones y paréntesis entre métricas y números. Una división entre cero da «sin dato».
            </span>
          </label>
          <label className="grid max-w-md gap-1 text-[13px] font-medium">
            Añadir una métrica a la fórmula
            <select
              value=""
              onChange={(event) => {
                if (event.target.value) insert(event.target.value);
              }}
              className={field}
            >
              <option value="">Elige una métrica…</option>
              {metrics.map((metric) => (
                <option key={metric.id} value={metric.id}>
                  {metric.nombre} ({metric.id})
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-3">
          <label className="grid content-start gap-1 text-[13px] font-medium">
            Métrica
            <select {...bind("metrica")} required className={field}>
              {metrics.map((metric) => (
                <option key={metric.id} value={metric.id}>
                  {metric.nombre}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[13px] font-medium">
            Solo estas cuentas
            <select {...multi("cuenta")} size={8} className={cn(field, "h-auto py-1")}>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.nombre}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[13px] font-medium">
            Solo estos diarios
            <select {...multi("diario")} size={8} className={cn(field, "h-auto py-1")}>
              {journals.map((journal) => (
                <option key={journal.id} value={journal.id}>
                  {journal.nombre}
                </option>
              ))}
            </select>
            <span className="font-normal text-muted-foreground">Ctrl o Cmd para elegir varios. Sirve para métricas contables.</span>
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Comprobando…" : "Guardar métrica"}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function DeleteMetric({ id }: { id: string }) {
  const [state, action, pending] = useActionState<MetricActionState, FormData>(removeMetric, null);
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="id" value={id} />
      <Result state={state} />
      <Button type="submit" size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={pending}>
        {pending ? "Borrando…" : "Borrar"}
      </Button>
    </form>
  );
}
