import { X } from "lucide-react";
import Link from "next/link";

import { PrintButton } from "@/components/dashboard/print-button";
import { Button } from "@/components/ui/button";
import { COMPARISONS, CROSS_KEYS, filterHref, type CrossKey, type FilterState } from "@/lib/filters";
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

/**
 * Barra de filtros global. Todo son enlaces y un formulario GET: el estado vive en la URL y
 * funciona sin JavaScript.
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
  return (
    <div data-filter-bar className="material sticky top-0 z-20 -mx-4 border-b px-4 py-3 xl:top-14">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <nav aria-label="Periodo" className="flex max-w-full overflow-x-auto rounded-lg border bg-card p-0.5">
          {PRESETS.map((item) => (
            <Link
              key={item.id}
              href={filterHref(path, state, { preset: item.id })}
              aria-current={state.preset === item.id ? "true" : undefined}
              scroll={false}
              className={cn(
                "inline-flex h-8 items-center rounded-md px-3 text-[13px] font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                state.preset === item.id && "bg-secondary text-foreground",
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <form action={path} method="get" className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-xs text-muted-foreground">
            Desde
            <input type="date" name="desde" defaultValue={state.range.desde} required className={cn(field, "tabular")} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Hasta
            <input type="date" name="hasta" defaultValue={state.range.hasta} required className={cn(field, "tabular")} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Comparar con
            <select name="comparar" defaultValue={state.comparison} className={cn(field, "max-w-52")}>
              {COMPARISONS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          {companies.length > 1 ? (
            <label className="grid gap-1 text-xs text-muted-foreground">
              Empresa
              <select name="empresa" defaultValue={state.company ?? ""} className={cn(field, "max-w-44")}>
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
          {CROSS_KEYS.map((key) =>
            state.cross[key] ? <input key={key} type="hidden" name={key} value={state.cross[key]} /> : null,
          )}
          <Button type="submit" variant="outline" size="sm" className="h-9">
            Aplicar
          </Button>
        </form>
        <div className="ml-auto">
          <PrintButton />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted-foreground">
        <span>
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
