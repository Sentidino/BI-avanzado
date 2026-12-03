"use client";

import {
  columnFilteringFeature,
  columnVisibilityFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Columns3, Download, ExternalLink, FileSpreadsheet, Search } from "lucide-react";
import { useMemo, useState } from "react";
import Link from "next/link";

import { Button } from "@/components/ui/button";
import { toCsv } from "@/lib/csv";
import { formatDate, formatEuros, formatInteger, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

import type { CellValue, DataColumn, DataRow } from "./types";

const NOT_EVALUABLE = "No evaluable";

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, basic: sortFn_basic },
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  filterFns: { includesString: filterFn_includesString },
  columnVisibilityFeature,
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
});
const helper = createColumnHelper<typeof features, DataRow>();

const NUMERIC = new Set<DataColumn["kind"]>(["money", "int", "percent", "days"]);

function text(value: CellValue): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "object" ? value.text : String(value);
}

/** Valor con el que se ordena y se busca: número para cifras, texto para el resto. */
function sortable(value: CellValue, kind: DataColumn["kind"]): string | number | null {
  const raw = text(value);
  if (raw === null) return null;
  return NUMERIC.has(kind) ? Number(raw) : raw;
}

/** Texto de la celda en formato es-ES. Los importes llegan como texto y solo aquí pasan a número. */
export function formatCell(value: CellValue, kind: DataColumn["kind"], empty?: string): string {
  const raw = text(value);
  if (raw === null) return empty ?? (kind === "text" || kind === "link" || kind === "page" || kind === "date" ? "—" : NOT_EVALUABLE);
  switch (kind) {
    case "money":
      return formatEuros(raw);
    case "int":
      return formatInteger(Number(raw));
    case "percent":
      return formatPercent(Number(raw) * 100);
    case "days":
      return Number(raw) === 1 ? "1 día" : `${formatInteger(Number(raw))} días`;
    case "date":
      return formatDate(raw);
    default:
      return raw;
  }
}

function Cell({ value, kind, empty }: { value: CellValue; kind: DataColumn["kind"]; empty?: string }) {
  const shown = formatCell(value, kind, empty);
  if (kind === "link" && value && typeof value === "object" && value.href) {
    return (
      <a href={value.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
        {shown}
        <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="sr-only">(abre en Odoo)</span>
      </a>
    );
  }
  if (kind === "page" && value && typeof value === "object" && value.href) {
    return (
      <Link href={value.href} className="font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
        {shown}
      </Link>
    );
  }
  return <span className={cn((shown === NOT_EVALUABLE || (value === null && empty)) && "text-muted-foreground")}>{shown}</span>;
}

const control =
  "h-9 rounded-md border border-input bg-transparent text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * Tabla de datos ya calculados por el motor: orden, búsqueda, columnas a elegir, paginación y
 * exportación de lo filtrado. Para tablas pequeñas y medianas; las de detalle con miles de filas
 * ordenan y paginan en el motor (DetailTable).
 */
export function DataTable({
  caption,
  columns,
  rows,
  rowKey,
  search,
  exportName,
  pageSize = 25,
  defaultSort,
  footer,
  empty = "No hay datos.",
}: {
  caption: string;
  columns: DataColumn[];
  rows: DataRow[];
  /** Columna que identifica cada fila. */
  rowKey: string;
  /** Texto de ayuda de la búsqueda. Sin él, no hay buscador. */
  search?: string;
  /** Nombre del archivo exportado, sin extensión. Sin él, no se exporta. */
  exportName?: string;
  pageSize?: number;
  defaultSort?: { id: string; desc: boolean };
  /** Fila de totales, calculada por el motor: la tabla no suma importes. */
  footer?: DataRow;
  empty?: string;
}) {
  const defs = useMemo(
    () =>
      helper.columns(columns.map((column) =>
        helper.accessor((row) => sortable(row[column.id] ?? null, column.kind), {
          id: column.id,
          header: column.label,
          sortFn: NUMERIC.has(column.kind) ? "basic" : "alphanumeric",
          sortUndefined: "last",
          enableHiding: column.hideable !== false,
          enableGlobalFilter: !NUMERIC.has(column.kind),
          cell: (info) => <Cell value={info.row.original[column.id] ?? null} kind={column.kind} empty={column.empty} />,
        }),
      )),
    [columns],
  );
  const [initialSorting] = useState(() => (defaultSort ? [defaultSort] : []));
  const table = useTable({
    features,
    columns: defs,
    data: rows,
    getRowId: (row) => String(text(row[rowKey] ?? null)),
    globalFilterFn: "includesString",
    initialState: {
      sorting: initialSorting,
      pagination: { pageIndex: 0, pageSize },
      columnVisibility: Object.fromEntries(columns.filter((c) => c.hidden).map((c) => [c.id, false])),
    },
  });

  const visible = table.getVisibleLeafColumns();
  const kindOf = (id: string) => columns.find((c) => c.id === id)!.kind;
  const filtered = table.getSortedRowModel().rows; // filtradas y ordenadas, sin paginar
  const pageCount = table.getPageCount();
  const globalFilter = String(table.state.globalFilter ?? "");

  function exportRows(): (string | null)[][] {
    return filtered.map((row) => visible.map((column) => {
      const value = row.original[column.id] ?? null;
      const kind = kindOf(column.id);
      // Cifras sin formato para que la hoja de cálculo las trate como números.
      return NUMERIC.has(kind) ? text(value) : kind === "date" ? text(value) : formatCell(value, kind);
    }));
  }
  function download(blob: Blob, extension: string) {
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: `${exportName}.${extension}` }).click();
    URL.revokeObjectURL(url);
  }
  const exportCsv = () => download(new Blob([toCsv(visible.map((c) => columns.find((d) => d.id === c.id)!.label), exportRows())], { type: "text/csv;charset=utf-8" }), "csv");
  const exportXlsx = async () => {
    const { buildWorkbook } = await import("@/lib/xlsx");
    const blob = await buildWorkbook(
      caption,
      visible.map((c) => {
        const kind = kindOf(c.id);
        return { label: columns.find((d) => d.id === c.id)!.label, type: NUMERIC.has(kind) ? ("number" as const) : kind === "date" ? ("date" as const) : undefined };
      }),
      exportRows(),
    );
    download(blob, "xlsx");
  };

  return (
    <div className="grid gap-3">
      {search || exportName || columns.some((c) => c.hideable !== false) ? (
        <div className="flex flex-wrap items-center gap-2">
          {search ? (
            <label className="relative min-w-0 flex-1 basis-56">
              <span className="sr-only">Buscar en «{caption}»</span>
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <input type="search" value={globalFilter} placeholder={search} onChange={(e) => table.setGlobalFilter(e.target.value)} className={cn(control, "w-full pr-3 pl-9")} />
            </label>
          ) : (
            <div className="flex-1" />
          )}
          <details className="relative">
            <summary className={cn(control, "flex cursor-pointer list-none items-center gap-1.5 px-3 font-medium select-none [&::-webkit-details-marker]:hidden")}>
              <Columns3 aria-hidden className="size-4" />
              Columnas
            </summary>
            <div className="pop absolute right-0 z-10 mt-1 grid w-52 gap-1 rounded-lg border bg-popover p-2 shadow-md">
              {table.getAllLeafColumns().filter((c) => c.getCanHide()).map((column) => (
                <label key={column.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent/60">
                  <input type="checkbox" checked={column.getIsVisible()} onChange={column.getToggleVisibilityHandler()} className="size-4 accent-[var(--primary)]" />
                  {columns.find((d) => d.id === column.id)!.label}
                </label>
              ))}
            </div>
          </details>
          {exportName ? (
            <>
              <Button type="button" variant="outline" size="sm" className="h-9" onClick={exportCsv} disabled={!filtered.length}>
                <Download aria-hidden />
                CSV
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-9" onClick={exportXlsx} disabled={!filtered.length}>
                <FileSpreadsheet aria-hidden />
                Excel
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      <div className="relative overflow-x-auto rounded-xl border bg-card shadow-xs">
        <table className="tabular w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            {table.getHeaderGroups().map((group) => (
              <tr key={group.id} className="border-b text-left text-xs text-muted-foreground">
                {group.headers.map((header) => {
                  const numeric = NUMERIC.has(kindOf(header.column.id));
                  const sorted = header.column.getIsSorted();
                  const Icon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
                  return (
                    <th
                      key={header.id}
                      scope="col"
                      aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                      className={cn("px-4 py-2.5 font-medium whitespace-nowrap", numeric && "text-right")}
                    >
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className={cn("inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50", numeric && "flex-row-reverse")}
                      >
                        {columns.find((c) => c.id === header.column.id)!.label}
                        <Icon aria-hidden className={cn("size-3.5", !sorted && "opacity-30")} />
                      </button>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr key={row.id} className="border-b last:border-0 hover:bg-accent/30">
                {row.getVisibleCells().map((cell, index) => {
                  const kind = kindOf(cell.column.id);
                  const Tag = index === 0 ? "th" : "td";
                  return (
                    <Tag
                      key={cell.id}
                      scope={index === 0 ? "row" : undefined}
                      className={cn("px-4 py-2 text-left", index === 0 ? "font-medium" : "font-normal", NUMERIC.has(kind) && "text-right whitespace-nowrap")}
                    >
                      <table.FlexRender cell={cell} />
                    </Tag>
                  );
                })}
              </tr>
            ))}
          </tbody>
          {footer && !globalFilter ? (
            <tfoot>
              <tr className="border-t-2 font-semibold">
                {visible.map((column, index) => {
                  const kind = kindOf(column.id);
                  return (
                    <td key={column.id} className={cn("px-4 py-2", NUMERIC.has(kind) && "text-right whitespace-nowrap")}>
                      {index === 0 ? (text(footer[column.id] ?? null) ?? "Total") : footer[column.id] !== undefined ? formatCell(footer[column.id] ?? null, kind) : ""}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          ) : null}
        </table>
        {filtered.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">{globalFilter ? "Nada coincide con la búsqueda." : empty}</p> : null}
      </div>
      {pageCount > 1 ? (
        <div className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
          <span>
            {formatInteger(filtered.length)} filas · página {table.state.pagination.pageIndex + 1} de {pageCount}
          </span>
          <div className="flex gap-1">
            <Button type="button" variant="outline" size="sm" onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} aria-label="Página anterior">
              <ChevronLeft aria-hidden />
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} aria-label="Página siguiente">
              <ChevronRight aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}
      {footer && globalFilter ? <p className="text-[13px] text-muted-foreground">Con la búsqueda activa no se muestra el total: sumaría filas que no se ven.</p> : null}
    </div>
  );
}
