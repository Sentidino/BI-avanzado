"use client";

import { Bookmark, GitCompareArrows, Layers, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useId, useState, useTransition } from "react";

import { compareScenariosAction, deleteScenarioAction, quickScenariosAction, saveScenarioAction, type ScenarioResult } from "@/app/(app)/simulador/[id]/laboratorio/escenarios-actions";
import { Delta } from "@/components/simulador/delta";
import { SimExportButtons } from "@/components/simulador/export-buttons";
import { Button } from "@/components/ui/button";
import { formatDate, formatEuros, formatPercent } from "@/lib/format";
import { compareSheets } from "@/lib/simulador-export";
import { signedEuros, toPalancas, type Levers } from "@/lib/simulador-lab";
import {
  checkMargin,
  checkName,
  compareRows,
  DEFAULT_MARGIN,
  deficitText,
  fromPalancas,
  MAX_COMPARE,
  MAX_MARGIN,
  MAX_NAME,
  MIN_COMPARE,
  MIN_MARGIN,
  rawSummary,
  type Compare,
  type Scenario,
  type ScenarioList,
} from "@/lib/simulador-scenarios";
import { cn } from "@/lib/utils";

const inputClass = "h-9 w-full rounded-lg border bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
const signedPct = (value: string) => `${Number(value) > 0 ? "+" : ""}${formatPercent(value)}`;

type Props = {
  planId: number;
  /** El plan tiene contenido del asistente: sin él no hay con qué reproducir un escenario. */
  saved: boolean;
  initial: ScenarioList | null;
  initialError: string | null;
  /** Las palancas que hay ahora en el laboratorio, para guardarlas. */
  levers: Levers;
  moved: number;
  months: string[];
  /** Para dar nombre a lo que se exporta. */
  planName: string;
  period: string;
  /** Carga un escenario guardado en las palancas del laboratorio. */
  onOpen: (levers: Levers, name: string) => void;
};

function NotCurrent() {
  return (
    <span
      title="El plan ha cambiado desde que lo guardaste. Las cifras guardadas son de entonces; al abrirlo o compararlo se recalculan con el plan de hoy."
      className="inline-flex items-center gap-1 rounded-full bg-status-warning/15 px-2 py-0.5 text-[11px] font-semibold text-foreground"
    >
      <TriangleAlert aria-hidden className="size-3" />
      No vigente
      <span className="sr-only">: el plan ha cambiado desde que lo guardaste, sus cifras guardadas son de entonces</span>
    </span>
  );
}

export function EscenariosPanel({ planId, saved, initial, initialError, levers, moved, months, planName, period, onOpen }: Props) {
  const [list, setList] = useState<ScenarioList | null>(initial);
  const [name, setName] = useState("");
  const [margin, setMargin] = useState(String(DEFAULT_MARGIN));
  const [selected, setSelected] = useState<number[]>([]);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [compare, setCompare] = useState<Compare | null>(null);
  const [error, setError] = useState<string | null>(initialError);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const nameId = useId();
  const marginId = useId();
  const hintId = useId();

  if (!saved) {
    return (
      <section aria-labelledby="escenarios-titulo" className="grid gap-2 rounded-xl border bg-card p-5">
        <h2 id="escenarios-titulo" className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Bookmark aria-hidden className="size-4" />
          Escenarios guardados
        </h2>
        <p className="text-sm text-muted-foreground">
          Para guardar y comparar escenarios hace falta un plan rellenado en el asistente: así el escenario se puede reproducir siempre con los mismos datos.{" "}
          <Link href={`/simulador/${planId}/asistente`} className="font-medium text-foreground underline underline-offset-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            Rellenar el plan con el asistente
          </Link>
        </p>
      </section>
    );
  }

  const scenarios = list?.escenarios ?? [];
  const mine = list?.es_mio ?? false;
  const full = list !== null && scenarios.length >= list.maximo;
  const canSave = mine && moved > 0 && !full && !pending;

  /** Aplica la respuesta de una acción: la lista nueva o el mensaje de error, sin tocar nada más. */
  const apply = (result: ScenarioResult<ScenarioList>, done: string) => {
    if (result.ok) {
      setList(result.data);
      setSelected((current) => current.filter((id) => result.data.escenarios.some((s) => s.id === id)));
      setCompare(null);
      setError(null);
      setMessage(done);
      return true;
    }
    setError(result.error);
    setMessage(null);
    return false;
  };

  const save = () => {
    const problem = checkName(name);
    if (problem) {
      setError(problem);
      return;
    }
    startTransition(async () => {
      const result = await saveScenarioAction({ id: planId, nombre: name, palancas: toPalancas(levers) });
      if (apply(result, `Escenario «${name.split(/\s+/).filter(Boolean).join(" ")}» guardado.`)) setName("");
    });
  };

  const quick = () => {
    const parsed = checkMargin(margin);
    if ("error" in parsed) {
      setError(parsed.error);
      return;
    }
    startTransition(async () => {
      apply(await quickScenariosAction({ id: planId, margen: parsed.value }), "Creados Prudente, Base y Optimista.");
    });
  };

  const remove = (scenario: Scenario) => {
    setConfirming(null);
    startTransition(async () => {
      apply(await deleteScenarioAction({ id: planId, escenario: scenario.id }), `Escenario «${scenario.nombre}» borrado.`);
    });
  };

  const open = (scenario: Scenario) => {
    const opened = fromPalancas(scenario.palancas);
    if (!opened) return;
    onOpen(opened, scenario.nombre);
    setError(null);
    setMessage(`Abierto «${scenario.nombre}» en el laboratorio: las cifras de arriba son las suyas, recalculadas con el plan de hoy.`);
  };

  const toggle = (id: number) => {
    setCompare(null);
    setSelected((current) => (current.includes(id) ? current.filter((x) => x !== id) : current.length >= MAX_COMPARE ? current : [...current, id]));
  };

  const runCompare = () =>
    startTransition(async () => {
      const result = await compareScenariosAction({ ids: selected });
      if (result.ok) {
        setCompare(result.data);
        setError(null);
        setMessage(`Comparados ${result.data.columnas.length} escenarios.`);
      } else {
        setError(result.error);
        setMessage(null);
      }
    });

  return (
    <section aria-labelledby="escenarios-titulo" className="grid min-w-0 gap-4 rounded-xl border bg-card p-5" aria-busy={pending}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="escenarios-titulo" className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Bookmark aria-hidden className="size-4" />
          Escenarios guardados
        </h2>
        {list ? (
          <span className="text-xs text-muted-foreground">
            {scenarios.length} de {list.maximo}
          </span>
        ) : null}
      </div>

      <div role="status" aria-live="polite" className="text-[13px] text-muted-foreground empty:hidden">
        {message}
      </div>
      {error ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      ) : null}

      {list && mine ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) save();
          }}
          className="grid gap-2 print:hidden"
        >
          <label htmlFor={nameId} className="text-[13px] font-medium">
            Nombre del escenario
          </label>
          <div className="flex flex-wrap gap-2">
            <input id={nameId} value={name} maxLength={MAX_NAME} onChange={(event) => setName(event.target.value)} aria-describedby={hintId} placeholder="Por ejemplo, Subida de precios" className={cn(inputClass, "min-w-0 flex-1 basis-56")} />
            <Button type="submit" disabled={!canSave}>
              Guardar este escenario
            </Button>
          </div>
          <p id={hintId} className="text-xs text-muted-foreground">
            {moved === 0 ? "Mueve alguna palanca para guardar un escenario. " : ""}
            {full ? `Este plan ya tiene el máximo de ${list.maximo} escenarios: borra alguno para guardar otro. ` : ""}
            Guardar no cambia el plan.
          </p>
        </form>
      ) : null}

      {list && !mine ? <p className="text-xs text-muted-foreground">Este plan es de otra persona: puedes abrir y comparar sus escenarios, pero no guardar ni borrar.</p> : null}

      {list && mine ? (
        <details className="rounded-lg border px-3 py-2 text-sm">
          <summary className="flex cursor-pointer items-center gap-2 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <Layers aria-hidden className="size-4 text-muted-foreground" />
            Crear prudente, base y optimista
          </summary>
          <div className="mt-3 grid gap-2">
            <p className="text-[13px] text-muted-foreground">
              Tres escenarios de un golpe: el volumen de ventas baja el margen que elijas (prudente), se queda como el plan (base) o sube lo mismo (optimista). Con un margen de {DEFAULT_MARGIN} %, por ejemplo, −{DEFAULT_MARGIN} %, 0 % y +{DEFAULT_MARGIN} %.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="grid gap-1">
                <label htmlFor={marginId} className="text-[13px] font-medium">
                  Margen de volumen (%)
                </label>
                <input id={marginId} inputMode="decimal" value={margin} onChange={(event) => setMargin(event.target.value)} className={cn(inputClass, "w-28")} aria-describedby={`${marginId}-ayuda`} />
              </div>
              <Button type="button" variant="outline" onClick={quick} disabled={pending || scenarios.length + 3 > list.maximo}>
                Crear los tres
              </Button>
            </div>
            <p id={`${marginId}-ayuda`} className="text-xs text-muted-foreground">
              De {MIN_MARGIN} a {MAX_MARGIN}. {scenarios.length + 3 > list.maximo ? "No caben tres más en este plan: borra alguno." : "Si ya hay escenarios con esos nombres, se dice y no se pisa nada."}
            </p>
          </div>
        </details>
      ) : null}

      {list && scenarios.length === 0 ? <p className="text-sm text-muted-foreground">Todavía no hay escenarios guardados en este plan.</p> : null}

      {scenarios.length > 0 ? (
        <>
          <ul aria-label="Escenarios guardados" className="grid gap-2">
            {scenarios.map((scenario) => {
              const openable = fromPalancas(scenario.palancas) !== null;
              const checkId = `${nameId}-c${scenario.id}`;
              return (
                <li key={scenario.id} className="grid gap-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold">{scenario.nombre}</h3>
                    {scenario.vigente ? null : <NotCurrent />}
                  </div>
                  <p className="text-[13px] text-muted-foreground">{rawSummary(scenario.palancas, months)}</p>
                  <p className="text-xs text-muted-foreground tabular">
                    Resultado al guardarlo: {formatEuros(scenario.resultado_guardado.resultado_total)} · {formatDate(scenario.creado)}
                    {scenario.creado_por ? ` · ${scenario.creado_por}` : ""}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">
                    <label htmlFor={checkId} className="inline-flex items-center gap-2 text-[13px]">
                      <input id={checkId} type="checkbox" checked={selected.includes(scenario.id)} disabled={!selected.includes(scenario.id) && selected.length >= MAX_COMPARE} onChange={() => toggle(scenario.id)} className="size-4 accent-primary" />
                      Comparar<span className="sr-only"> «{scenario.nombre}»</span>
                    </label>
                    <Button type="button" variant="outline" size="sm" onClick={() => open(scenario)} disabled={!openable}>
                      Abrir<span className="sr-only"> «{scenario.nombre}» en el laboratorio</span>
                    </Button>
                    {!openable ? <span className="text-xs text-muted-foreground">Tiene palancas que no se pueden mostrar aquí; se puede comparar.</span> : null}
                    {mine ? (
                      confirming === scenario.id ? (
                        <span className="inline-flex flex-wrap items-center gap-2 text-[13px]">
                          ¿Borrar «{scenario.nombre}»?
                          <Button type="button" variant="destructive" size="sm" onClick={() => remove(scenario)} disabled={pending}>
                            Sí, borrar
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(null)}>
                            Cancelar
                          </Button>
                        </span>
                      ) : (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(scenario.id)}>
                          Borrar<span className="sr-only"> «{scenario.nombre}»</span>
                        </Button>
                      )
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <Button type="button" onClick={runCompare} disabled={selected.length < MIN_COMPARE || pending}>
              <GitCompareArrows aria-hidden />
              Comparar escenarios ({selected.length})
            </Button>
            <span className="text-xs text-muted-foreground">Marca de {MIN_COMPARE} a {MAX_COMPARE}. La primera marcada es la referencia.</span>
          </div>
        </>
      ) : null}

      {compare ? <Comparison compare={compare} months={months} planName={planName} period={period} /> : null}
    </section>
  );
}

/** Columnas lado a lado; cada diferencia es contra la primera, calculada por el motor. */
function Comparison({ compare, months, planName, period }: { compare: Compare; months: string[]; planName: string; period: string }) {
  const rows = compareRows(compare);
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Comparación</h3>
        <SimExportButtons planName={planName} period={period} kind="comparacion" getSheets={() => compareSheets(compare, compare.columnas.map((column) => rawSummary(column.palancas, months)))} />
      </div>
      {/* `relative`: el texto solo para lectores (sr-only) es absoluto y, sin él, escaparía del desplazamiento y ensancharía la página. */}
      <div className="relative overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[34rem] border-collapse text-sm">
          <caption className="px-3 py-2 text-left text-xs text-muted-foreground">
            Todos recalculados hoy con el plan actual; las diferencias son frente a «{compare.columnas[0]?.nombre}». {compare.etiqueta}.
          </caption>
          <thead>
            <tr className="border-b bg-muted/40 text-left">
              <th scope="col" className="px-3 py-2 font-medium">
                <span className="sr-only">Cifra</span>
              </th>
              {compare.columnas.map((column, index) => (
                <th key={column.id} scope="col" className="px-3 py-2 align-top font-semibold">
                  {column.nombre}
                  {index === 0 ? <span className="block text-[11px] font-normal text-muted-foreground">Referencia</span> : null}
                  {column.vigente ? null : <span className="mt-1 block text-[11px] font-normal text-muted-foreground">Guardado con un plan anterior</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b last:border-b-0">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  {row.label}
                </th>
                {row.cells.map((cell, index) => (
                  <td key={compare.columnas[index]?.id} className="px-3 py-2 align-top tabular">
                    <span className="block font-semibold">{formatEuros(cell.value)}</span>
                    {cell.diff !== null ? <Delta value={cell.diff} against="la referencia" text={`${signedEuros(cell.diff)}${cell.diffPct ? ` (${signedPct(cell.diffPct)})` : ""}`} /> : null}
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-3 py-2 text-left font-medium">
                Meses sin caja
              </th>
              {compare.columnas.map((column) => (
                <td key={column.id} className="px-3 py-2 tabular">
                  {deficitText(column)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
