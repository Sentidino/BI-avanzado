"use client";

import { ArrowDown, ArrowUp, Columns3, Download, ExternalLink, FileSpreadsheet, Search } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { toCsv } from "@/lib/csv";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

export type Column<R> = {
  id: string;
  label: string;
  /** Clave de orden que entiende el motor, si la columna se puede ordenar. */
  sort?: string;
  numeric?: boolean;
  /** Columna de fecha (AAAA-MM-DD): en Excel se exporta como fecha. */
  date?: boolean;
  render: (row: R) => React.ReactNode;
  csv: (row: R) => string | null;
};

export type Page<R> = { filas: R[]; total: { filas: number } & Record<string, string | number> };
type Result<R> = { ok: true; data: Page<R> } | { ok: false; error: string };

export type TableDef<R> = {
  columns: Column<R>[];
  defaultHidden: string[];
  defaultSort: string;
  /** Singular y plural de lo que lista la tabla. */
  noun: [string, string];
  searchPlaceholder: string;
  rowKey: (row: R) => number;
  odoo: (row: R) => { url: string | null; name: string };
  /** Total de una columna numérica, ya formateado, o null si no tiene. */
  total: (columnId: string, total: Page<R>["total"]) => string | null;
  load: (input: Record<string, unknown>) => Promise<Result<R>>;
};

const PAGE = 50;

/**
 * Tabla de detalle: orden, búsqueda, columnas a elegir, totales y exportación. El orden, la
 * búsqueda y la paginación los resuelve el motor; el total suma todo, no solo lo que se ve.
 */
export function createDetailTable<R>(def: TableDef<R>) {
  return function DetailTable({
    initial,
    request,
    name,
  }: {
    initial: Page<R>;
    /** Periodo y filtros fijos de la consulta. */
    request: Record<string, unknown>;
    /** Nombre del archivo exportado, sin extensión. */
    name: string;
  }) {
    const [data, setData] = useState(initial);
    const [search, setSearch] = useState("");
    const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" }>({ key: def.defaultSort, dir: "desc" });
    const [hidden, setHidden] = useState<string[]>(def.defaultHidden);
    const [error, setError] = useState<string | null>(null);
    const [pending, startTransition] = useTransition();
    const touched = useRef(false);
    const counter = useRef(0);

    const query = (extra: Record<string, unknown>) => ({
      ...request,
      busqueda: search,
      orden: sort.key,
      sentido: sort.dir,
      ...extra,
    });

    useEffect(() => {
      if (!touched.current) return;
      const id = ++counter.current;
      const timer = setTimeout(() => {
        startTransition(async () => {
          const result = await def.load({ ...request, busqueda: search, orden: sort.key, sentido: sort.dir, limite: PAGE });
          if (id !== counter.current) return;
          if (result.ok) {
            setData(result.data);
            setError(null);
          } else setError(result.error);
        });
      }, 300);
      return () => clearTimeout(timer);
    }, [search, sort, request]);

    const more = () =>
      startTransition(async () => {
        const result = await def.load(query({ limite: PAGE, desplazamiento: data.filas.length }));
        if (result.ok) setData({ ...result.data, filas: [...data.filas, ...result.data.filas] });
        else setError(result.error);
      });

    const exportCsv = () =>
      startTransition(async () => {
        const result = await def.load(query({ limite: 1000 }));
        if (!result.ok) return setError(result.error);
        const columns = def.columns.filter((c) => !hidden.includes(c.id));
        const csv = toCsv(
          columns.map((c) => c.label),
          result.data.filas.map((row) => columns.map((c) => c.csv(row))),
        );
        const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        const link = Object.assign(document.createElement("a"), { href: url, download: `${name}.csv` });
        link.click();
        URL.revokeObjectURL(url);
      });


    const download = (blob: Blob, extension: string) => {
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement("a"), { href: url, download: `${name}.${extension}` });
      link.click();
      URL.revokeObjectURL(url);
    };

    const exportXlsx = () =>
      startTransition(async () => {
        const result = await def.load(query({ limite: 1000 }));
        if (!result.ok) return setError(result.error);
        const visible = def.columns.filter((c) => !hidden.includes(c.id));
        const { buildWorkbook } = await import("@/lib/xlsx");
        const blob = await buildWorkbook(
          def.noun[1],
          visible.map((c) => ({ label: c.label, type: c.numeric ? "number" : c.date ? "date" : undefined })),
          result.data.filas.map((row) => visible.map((c) => c.csv(row))),
        );
        download(blob, "xlsx");
      });

    const columns = def.columns.filter((c) => !hidden.includes(c.id));
    const control =
      "h-9 rounded-md border border-input bg-transparent text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

    return (
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-56">
            <span className="sr-only">Buscar en la tabla</span>
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={search}
              placeholder={def.searchPlaceholder}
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
              {def.columns.map((column) => (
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
          <Button type="button" variant="outline" size="sm" className="h-9" onClick={exportXlsx} disabled={pending || data.total.filas === 0}>
            <FileSpreadsheet aria-hidden />
            Excel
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
                            key: column.sort as string,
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
              {data.filas.map((row) => {
                const odoo = def.odoo(row);
                return (
                  <tr key={def.rowKey(row)} className="hover:bg-accent/30">
                    {columns.map((column) => (
                      <td key={column.id} className={cn("max-w-64 truncate py-2 pr-4", column.numeric && "text-right whitespace-nowrap")}>
                        {column.render(row)}
                      </td>
                    ))}
                    <td className="py-2 text-right">
                      {odoo.url ? (
                        <a
                          href={odoo.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Abrir ${odoo.name} en Odoo`}
                          className="inline-flex size-7 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <ExternalLink aria-hidden className="size-4" />
                          <span className="sr-only">Abrir {odoo.name} en Odoo</span>
                        </a>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {data.total.filas > 0 ? (
              <tfoot>
                <tr className="border-t-2 font-semibold">
                  {columns.map((column, index) => (
                    <td key={column.id} className={cn("py-2 pr-4", column.numeric && "text-right whitespace-nowrap")}>
                      {index === 0
                        ? `Total · ${formatInteger(data.total.filas)} ${data.total.filas === 1 ? def.noun[0] : def.noun[1]}`
                        : (def.total(column.id, data.total) ?? "")}
                    </td>
                  ))}
                  <td />
                </tr>
              </tfoot>
            ) : null}
          </table>
          {data.total.filas === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {search ? "Nada coincide con la búsqueda." : `No hay ${def.noun[1]} con estos filtros.`}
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
  };
}
