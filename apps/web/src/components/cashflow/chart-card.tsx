"use client";

import { ChartColumn, Sparkles, Table2 } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { useAssistant } from "@/components/assistant/provider";
import { cn } from "@/lib/utils";

export type TableData = {
  columns: string[];
  rows: (string | null)[][];
  /** Enlace de cada fila: la misma profundización que un clic en la gráfica, también con teclado. */
  links?: (string | null | undefined)[];
};

export function LegendItem({ color, label, line }: { color: string; label: string; line?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
      <span
        aria-hidden
        className={cn("inline-block w-3 rounded-[3px]", line ? "h-0.5" : "h-3")}
        style={{ background: color }}
      />
      {label}
    </span>
  );
}

/** Marco de una gráfica: título, leyenda y la misma información en tabla para quien la prefiera. */
export function ChartCard({
  title,
  description,
  legend,
  table,
  toolbar,
  children,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  legend?: React.ReactNode;
  table: TableData;
  /** Controles propios de la tarjeta, a la izquierda de Gráfica y Tabla. */
  toolbar?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const id = useId();
  const assistant = useAssistant();
  return (
    <section aria-labelledby={id} className={cn("rounded-xl border bg-card p-5 sm:p-6", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-[62ch]">
          <h2 id={id} className="text-base font-semibold tracking-tight">
            {title}
          </h2>
          {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
        </div>
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          {toolbar}
          {assistant ? (
            <button
              type="button"
              onClick={() => assistant.ask({ elemento: title })}
              title="Preguntar a la IA sobre esto"
              className="press inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Sparkles aria-hidden className="size-3.5" />
              <span className="sr-only sm:not-sr-only">Preguntar</span>
              <span className="sr-only"> a la IA sobre {title}</span>
            </button>
          ) : null}
        <div role="group" aria-label="Formato" className="flex rounded-lg border p-0.5">
          {(
            [
              ["chart", "Gráfica", ChartColumn],
              ["table", "Tabla", Table2],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                view === key && "bg-secondary text-foreground",
              )}
            >
              <Icon aria-hidden className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
        </div>
      </header>
      {legend && view === "chart" ? (
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5">{legend}</div>
      ) : null}
      <div className="mt-4">
        {view === "chart" ? (
          children
        ) : (
          <div className="overflow-x-auto">
            <table className="tabular w-full min-w-max text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  {table.columns.map((column, index) => (
                    <th key={column} scope="col" className={cn("py-2 pr-4 font-medium", index > 0 && "text-right")}>
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {table.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) =>
                      c === 0 ? (
                        <th key={c} scope="row" className="py-2 pr-4 text-left font-normal">
                          {table.links?.[r] ? (
                            <Link href={table.links[r]!} scroll={false} className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                              {cell}
                            </Link>
                          ) : (
                            cell
                          )}
                        </th>
                      ) : (
                        <td key={c} className="py-2 pr-4 text-right">
                          {cell ?? "—"}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
