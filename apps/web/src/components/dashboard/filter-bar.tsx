import { ArrowUp, CalendarRange, ChevronDown, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import Link from "next/link";

import { PrintButton } from "@/components/dashboard/print-button";
import { Button } from "@/components/ui/button";
import { COMPARISONS, CROSS_KEYS, filterHref, isCustomized, parentPeriod, type CrossKey, type FilterState } from "@/lib/filters";
import { formatDate } from "@/lib/format";
import { PRESETS } from "@/lib/periods";
import { cn } from "@/lib/utils";

const field =
  "h-9 rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export type CrossLabel = {
  key: CrossKey;
  label: string;
  value: string;
  /** Filtros que dependen de este y se quitan con él (la cuenta depende de la partida). */
  also?: CrossKey[];
};

function FilterForm({ path, state, companies, stacked = false }: { path: string; state: FilterState; companies: { id: number; nombre: string }[]; stacked?: boolean }) {
  return (
    <form action={path} method="get" className={cn("flex flex-wrap items-end gap-2", stacked && "grid grid-cols-2")}>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Desde
        <input type="date" name="desde" defaultValue={state.range.desde} required className={cn(field, "tabular")} />
      </label>
      <label className="grid gap-1 text-xs text-muted-foreground">
        Hasta
        <input type="date" name="hasta" defaultValue={state.range.hasta} required className={cn(field, "tabular")} />
      </label>
      <label className={cn("grid gap-1 text-xs text-muted-foreground", stacked && "col-span-2")}>
        Comparar con
        <select name="comparar" defaultValue={state.comparison} className={cn(field, !stacked && "max-w-48")}>
          {COMPARISONS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      {companies.length > 1 ? (
        <label className={cn("grid gap-1 text-xs text-muted-foreground", stacked && "col-span-2")}>
          Empresa
          <select name="empresa" defaultValue={state.company ?? ""} className={cn(field, !stacked && "max-w-44")}>
            <option value="">Todas</option>
            {companies.map((item) => (
              <option key={item.id} value={item.id}>
                {item.nombre}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {state.grain !== "mes" ? <input type="hidden" name="detalle" value={state.grain} /> : null}
      {CROSS_KEYS.map((key) => (state.cross[key] ? <input key={key} type="hidden" name={key} value={state.cross[key]} /> : null))}
      <Button type="submit" variant="outline" size="sm" className={cn("h-9", stacked && "col-span-2")}>
        Aplicar
      </Button>
    </form>
  );
}

/**
 * Barra de filtros global. Todo son enlaces y un formulario GET: el estado vive en la URL y
 * funciona sin JavaScript. En móvil, las fechas y la comparación se pliegan tras un botón.
 */
export function FilterBar({
  path,
  state,
  companies,
  crossLabels = [],
}: {
  path: string;
  state: FilterState;
  companies: { id: number; nombre: string }[];
  crossLabels?: CrossLabel[];
}) {
  const parent = parentPeriod(state);
  const clearAll = filterHref(path, state, {
    cross: Object.fromEntries(crossLabels.flatMap((item) => [item.key, ...(item.also ?? [])]).map((key) => [key, null])),
  });
  return (
    <div data-filter-bar className="material sticky top-14 z-20 -mx-4 border-b px-4 py-3 lg:-mx-8 lg:px-8">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <nav aria-label="Periodo" className="flex max-w-full overflow-x-auto rounded-lg border bg-card p-0.5 shadow-xs">
          {PRESETS.map((item) => (
            <Link
              key={item.id}
              href={filterHref(path, state, { preset: item.id })}
              aria-current={state.preset === item.id ? "true" : undefined}
              scroll={false}
              className={cn(
                "inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                state.preset === item.id && "bg-secondary text-foreground shadow-xs",
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="hidden sm:block">
          <FilterForm path={path} state={state} companies={companies} />
        </div>
      </div>
      <details className="group mt-2 sm:hidden">
        <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border bg-card px-3 text-[13px] font-medium text-muted-foreground shadow-xs [&::-webkit-details-marker]:hidden">
          <SlidersHorizontal aria-hidden className="size-3.5" />
          Fechas y comparación
          <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-3">
          <FilterForm path={path} state={state} companies={companies} stacked />
        </div>
      </details>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <CalendarRange aria-hidden className="size-3.5" />
          Del {formatDate(state.range.desde)} al {formatDate(state.range.hasta)}
        </span>
        {crossLabels.map((item) => (
          <Link
            key={item.key}
            href={filterHref(path, state, {
              cross: Object.fromEntries([item.key, ...(item.also ?? [])].map((key) => [key, null])),
            })}
            scroll={false}
            title="Quitar este filtro"
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 pr-2 pl-3 text-[13px] font-medium text-foreground transition-colors outline-none hover:bg-primary/15 focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <span className="text-muted-foreground">{item.label}:</span> {item.value}
            <X aria-hidden className="size-3.5" />
            <span className="sr-only">Quitar filtro</span>
          </Link>
        ))}
        {parent ? (
          <Link
            href={filterHref(path, state, { range: parent.range, grain: parent.grain })}
            scroll={false}
            className="inline-flex h-7 items-center gap-1 rounded-full border bg-card px-2.5 text-[13px] font-medium text-foreground shadow-xs transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ArrowUp aria-hidden className="size-3.5" />
            Subir a {parent.label}
          </Link>
        ) : null}
        {crossLabels.length > 1 ? (
          <Link href={clearAll} scroll={false} className="rounded-sm text-[13px] font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
            Quitar todos
          </Link>
        ) : null}
        <div className="ml-auto flex items-center gap-2">
          {isCustomized(state) ? (
            <Link
              href={path}
              scroll={false}
              title="Vuelve a la vista inicial: este año, sin filtros"
              className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <RotateCcw aria-hidden className="size-3.5" />
              Restablecer
            </Link>
          ) : null}
          <PrintButton />
        </div>
      </div>
    </div>
  );
}

/** Pie común: de cuándo son los datos y si el cuadre con Odoo falló. */
export function DataFooter({ sync, reliable }: { sync: string | null; reliable: boolean }) {
  return (
    <footer className="border-t pt-4 text-[13px] text-muted-foreground">
      {sync ? `Datos de Odoo a ${sync}.` : "Todavía no se ha sincronizado con Odoo."}{" "}
      {reliable ? (
        "El último cuadre con Odoo fue correcto."
      ) : (
        <strong className="font-medium text-destructive">
          El último cuadre con Odoo tiene diferencias: revisa Ajustes &gt; Datos antes de fiarte de estas cifras.
        </strong>
      )}
    </footer>
  );
}
