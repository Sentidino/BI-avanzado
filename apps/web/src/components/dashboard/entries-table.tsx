"use client";

import { ArrowDown, ArrowUp, Columns3, Download, ExternalLink, Search } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";

import { loadEntries } from "@/app/(app)/entries-action";
import { Button } from "@/components/ui/button";
import { csvAmount, toCsv } from "@/lib/csv";
import type { Entries, EntriesRequest, Entry } from "@/lib/dashboard";
import { formatDate, formatEurosExact, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

type SortKey = NonNullable<EntriesRequest["orden"]>;
type Column = {
  id: string;
  label: string;
  sort?: SortKey;
  numeric?: boolean;
  render: (row: Entry) => React.ReactNode;
  csv: (row: Entry) => string | null;
};

const COLUMNS: Column[] = [
  { id: "fecha", label: "Fecha", sort: "fecha", render: (r) => formatDate(r.fecha), csv: (r) => r.fecha },
  { id: "asiento", label: "Asiento", render: (r) => r.asiento ?? "—", csv: (r) => r.asiento },
  {
    id: "cuenta",
    label: "Cuenta",
    sort: "cuenta",
    render: (r) => (
      <>
        <span className="text-muted-foreground">{r.cuenta_codigo}</span> {r.cuenta}
      </>
    ),
    csv: (r) => `${r.cuenta_codigo ?? ""} ${r.cuenta ?? ""}`.trim(),
  },
  { id: "contacto", label: "Contacto", sort: "contacto", render: (r) => r.contacto ?? "—", csv: (r) => r.contacto },
  { id: "concepto", label: "Concepto", render: (r) => r.concepto ?? "—", csv: (r) => r.concepto },
  { id: "debe", label: "Debe", numeric: true, render: (r) => (Number(r.debe) ? formatEurosExact(r.debe) : ""), csv: (r) => csvAmount(r.debe) },
  { id: "haber", label: "Haber", numeric: true, render: (r) => (Number(r.haber) ? formatEurosExact(r.haber) : ""), csv: (r) => csvAmount(r.haber) },
  { id: "saldo", label: "Saldo", sort: "importe", numeric: true, render: (r) => formatEurosExact(r.saldo), csv: (r) => csvAmount(r.saldo) },
];
const DEFAULT_HIDDEN = ["asiento"];
const PAGE = 50;

/** Apuntes que componen una cifra: orden, búsqueda, columnas a elegir, totales y exportación. */
export function EntriesTable({
  initial,
  periodo,
  filtros,
  name,
}: {
  initial: Entries;
  periodo: EntriesRequest["periodo"];
  filtros: EntriesRequest["filtros"];
  /** Nombre del archivo exportado, sin extensión. */
  name: string;
}) {
  const [data, setData] = useState(initial);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "fecha", dir: "desc" });
  const [hidden, setHidden] = useState<string[]>(DEFAULT_HIDDEN);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const touched = useRef(false);
  const request = useRef(0);

  useEffect(() => {
    if (!touched.current) return;
    const id = ++request.current;
    const timer = setTimeout(() => {
      startTransition(async () => {
        const result = await loadEntries({ periodo, filtros, busqueda: search, orden: sort.key, sentido: sort.dir, limite: PAGE });
        if (id !== request.current) return;
        if (result.ok) {
          setData(result.data);
          setError(null);
        } else setError(result.error);
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [search, sort, periodo, filtros]);

  const more = () =>
    startTransition(async () => {
      const result = await loadEntries({
        periodo, filtros, busqueda: search, orden: sort.key, sentido: sort.dir, limite: PAGE, desplazamiento: data.filas.length,
      }); // prettier-ignore
      if (result.ok) setData({ ...result.data, filas: [...data.filas, ...result.data.filas] });
      else setError(result.error);
    });

  const exportCsv = () =>
    startTransition(async () => {
      const result = await loadEntries({ periodo, filtros, busqueda: search, orden: sort.key, sentido: sort.dir, limite: 1000 });
      if (!result.ok) return setError(result.error);
      const columns = COLUMNS.filter((c) => !hidden.includes(c.id));
      const csv = toCsv(
        columns.map((c) => c.label),
        result.data.filas.map((row) => columns.map((c) => c.csv(row))),
      );
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = Object.assign(document.createElement("a"), { href: url, download: `${name}.csv` });
      link.click();
      URL.revokeObjectURL(url);
    });

  const columns = COLUMNS.filter((c) => !hidden.includes(c.id));
  const control =
    "h-9 rounded-md border border-input bg-transparent text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-56">
          <span className="sr-only">Buscar en los apuntes</span>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={search}
            placeholder="Buscar por asiento, cuenta, contacto o concepto"
            onChange={(event) => {
              touched.current = true;
              setSearch(event.target.value);
            }}
            className={cn(control, "w-full pr-3 pl-9")}
          />
        </label>
        <details className="relative">
          <summary className={cn(control, "flex cursor-pointer list-none items-center gap-1.5 px-3 font-medium select-none [&::-webkit-details-marker]:hidden")}>
            <Columns3 aria-hidden className="size-4" />
            Columnas
          </summary>
          <div className="pop absolute right-0 z-10 mt-1 grid w-44 gap-1 rounded-lg border bg-popover p-2 shadow-md">
            {COLUMNS.map((column) => (
              <label key={column.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent/60">
                <input
                  type="checkbox"
                  checked={!hidden.includes(column.id)}
                  onChange={() =>
                    setHidden((current) =>
                      current.includes(column.id) ? current.filter((c) => c !== column.id) : [...current, column.id],
                    )
                  }
                  className="size-4 accent-[var(--primary)]"
                />
                {column.label}
              </label>
            ))}
          </div>
        </details>
        <Button type="button" variant="outline" size="sm" className="h-9" onClick={exportCsv} disabled={pending || data.total.filas === 0}>
          <Download aria-hidden />
          CSV
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className={cn("relative mt-3 overflow-x-auto transition-opacity", pending && "opacity-55")} aria-busy={pending}>
        <table className="tabular w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              {columns.map((column) => (
                <th
                  key={column.id}
                  scope="col"
                  aria-sort={column.sort && sort.key === column.sort ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}
                  className={cn("py-2 pr-4 font-medium whitespace-nowrap", column.numeric && "text-right")}
                >
                  {column.sort ? (
                    <button
                      type="button"
                      onClick={() => {
                        touched.current = true;
                        setSort((current) => ({
                          key: column.sort as SortKey,
                          dir: current.key === column.sort && current.dir === "desc" ? "asc" : "desc",
                        }));
                      }}
                      className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      {column.label}
                      {sort.key === column.sort ? (
                        sort.dir === "asc" ? <ArrowUp aria-hidden className="size-3.5" /> : <ArrowDown aria-hidden className="size-3.5" />
                      ) : null}
                    </button>
                  ) : (
                    column.label
                  )}
                </th>
              ))}
              <th scope="col" className="py-2 font-medium">
                <span className="sr-only">Abrir en Odoo</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.filas.map((row) => (
              <tr key={row.apunte_id} className="hover:bg-accent/30">
                {columns.map((column) => (
                  <td key={column.id} className={cn("max-w-64 truncate py-2 pr-4", column.numeric && "text-right whitespace-nowrap")}>
                    {column.render(row)}
                  </td>
                ))}
                <td className="py-2 text-right">
                  {row.url_odoo ? (
                    <a
                      href={row.url_odoo}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Abrir ${row.asiento ?? "el asiento"} en Odoo`}
                      className="inline-flex size-7 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <ExternalLink aria-hidden className="size-4" />
                      <span className="sr-only">Abrir {row.asiento ?? "el asiento"} en Odoo</span>
                    </a>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
          {data.total.filas > 0 ? (
            <tfoot>
              <tr className="border-t-2 font-semibold">
                {columns.map((column, index) => (
                  <td key={column.id} className={cn("py-2 pr-4", column.numeric && "text-right whitespace-nowrap")}>
                    {index === 0
                      ? `Total · ${formatInteger(data.total.filas)} apuntes`
                      : column.id === "debe" || column.id === "haber" || column.id === "saldo"
                        ? formatEurosExact(data.total[column.id])
                        : ""}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          ) : null}
        </table>
        {data.total.filas === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {search ? "Ningún apunte coincide con la búsqueda." : "No hay apuntes contabilizados con estos filtros."}
          </p>
        ) : null}
      </div>
      {data.filas.length < data.total.filas ? (
        <div className="mt-3 flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
          <span>
            Se muestran {formatInteger(data.filas.length)} de {formatInteger(data.total.filas)}. El total suma todos.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={more} disabled={pending}>
            Cargar más
          </Button>
        </div>
      ) : null}
    </div>
  );
}
