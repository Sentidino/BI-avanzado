"use client";

import { ClipboardPaste, Download, FileSpreadsheet, LoaderCircle, TriangleAlert, Upload, X } from "lucide-react";
import { useRef, useState } from "react";

import { importTableAction } from "@/app/(app)/simulador/[id]/asistente/actions";
import { Button } from "@/components/ui/button";
import { formatEuros } from "@/lib/format";
import {
  fileToGrid,
  gridLimit,
  parseClipboard,
  templateSheet,
  type Grid,
  type TableImport,
  type TableView,
} from "@/lib/simulador-table";
import { toPlanJson, type PlanContent } from "@/lib/simulador-wizard";
import { cn } from "@/lib/utils";

const MAX_SHOWN = 30;

const ACTION_LABEL = { actualiza: "Cambia", crea: "Nueva", sin_cambios: "Sin cambios" } as const;

type Props = {
  plan: PlanContent;
  view: TableView | null;
  /** Se llama con el plan nuevo cuando el usuario aplica una tabla sin errores. */
  onApply: (plan: PlanContent, changed: { tipo: "ventas" | "gastos"; nombre: string }[]) => void;
  disabled?: boolean;
};

/**
 * Descargar la plantilla, subir un Excel o pegar una tabla completa, siempre con una **vista previa**
 * antes de cambiar nada. El archivo se lee aquí, en el navegador, y al motor solo viaja el texto de
 * las celdas; el motor valida cada una y devuelve un mensaje por celda mala.
 */
export function TableTools({ plan, view, onApply, disabled = false }: Props) {
  const [preview, setPreview] = useState<TableImport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const check = async (grid: Grid) => {
    const limit = gridLimit(grid);
    if (limit) return setProblem(limit);
    const response = await importTableAction({ plan: toPlanJson(plan), filas: grid });
    if (!response.ok) return setProblem(response.error);
    setPreview(response.data);
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    setPreview(null);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const download = () =>
    run(async () => {
      if (!view) return setProblem("La tabla todavía no está cargada.");
      const { buildWorkbook } = await import("@/lib/xlsx");
      const { columns, rows } = templateSheet(view);
      const url = URL.createObjectURL(await buildWorkbook("Plan", columns, rows));
      const link = document.createElement("a");
      link.href = url;
      link.download = "plantilla-del-plan.xlsx";
      link.click();
      URL.revokeObjectURL(url);
    });

  const upload = (selected: File | undefined) => {
    if (!selected) return;
    void run(async () => {
      const read = await fileToGrid(selected);
      if (!read.ok) return setProblem(read.error);
      await check(read.grid);
    }).finally(() => {
      if (file.current) file.current.value = "";
    });
  };

  const applyPasted = () =>
    run(async () => {
      const grid = parseClipboard(text);
      if (grid.length === 0) return setProblem("No hay nada que pegar: copia la tabla desde Excel, con la fila de títulos.");
      await check(grid);
    });

  const apply = () => {
    if (!preview?.plan) return;
    onApply(
      preview.plan,
      preview.filas.filter((row) => row.accion !== "sin_cambios").map((row) => ({ tipo: row.tipo, nombre: row.nombre })),
    );
    setPreview(null);
    setPasting(false);
    setText("");
  };

  const changed = preview?.filas.filter((row) => row.accion !== "sin_cambios") ?? [];

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={download} disabled={disabled || busy || !view}>
          <Download aria-hidden />
          Descargar la plantilla de Excel
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()} disabled={disabled || busy}>
          {busy ? <LoaderCircle aria-hidden className="animate-spin" /> : <Upload aria-hidden />}
          Subir un Excel
        </Button>
        <input ref={file} type="file" accept=".xlsx" className="sr-only" aria-label="Archivo de Excel con la tabla del plan" tabIndex={-1} onChange={(event) => upload(event.target.files?.[0])} />
        <Button type="button" variant="outline" size="sm" onClick={() => setPasting((open) => !open)} disabled={disabled || busy} aria-expanded={pasting}>
          <ClipboardPaste aria-hidden />
          Pegar una tabla
        </Button>
      </div>

      {pasting ? (
        <div className="grid gap-2 rounded-lg border bg-card p-3">
          <label htmlFor="tabla-pegada" className="text-sm font-medium">
            Pega aquí la tabla copiada de Excel
          </label>
          <p className="text-xs text-muted-foreground">Con la fila de títulos (Tipo, Concepto y un mes por columna). Verás una vista previa antes de que cambie nada.</p>
          <textarea id="tabla-pegada" rows={5} value={text} onChange={(event) => setText(event.target.value)} className="w-full rounded-md border border-input bg-transparent p-2 font-mono text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
          <Button type="button" size="sm" onClick={applyPasted} disabled={busy || text.trim() === ""} className="w-fit">
            Revisar la tabla pegada
          </Button>
        </div>
      ) : null}

      {problem ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem}
        </p>
      ) : null}

      {preview ? (
        <section aria-label="Vista previa de la tabla" className="grid gap-3 rounded-xl border bg-card p-4">
          <header className="flex items-start justify-between gap-3">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <FileSpreadsheet aria-hidden className="size-4" />
              {preview.errores.length > 0 ? `Hay ${preview.errores.length} ${preview.errores.length === 1 ? "error" : "errores"} en la tabla` : preview.sin_cambios ? "La tabla es igual que tu plan" : "Esto es lo que cambiaría"}
            </h3>
            <button type="button" onClick={() => setPreview(null)} aria-label="Cerrar la vista previa" className="grid size-7 place-items-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
              <X aria-hidden className="size-4" />
            </button>
          </header>
          {preview.errores.length > 0 ? (
            <>
              <p className="text-sm text-muted-foreground">No se ha cambiado nada. Corrige estas celdas en tu archivo y vuelve a subirlo:</p>
              <ul className="grid gap-1.5 text-sm">
                {preview.errores.slice(0, MAX_SHOWN).map((error) => (
                  <li key={`${error.celda ?? "x"}-${error.mensaje}`} className="flex items-start gap-2">
                    {error.celda ? <code className="mt-0.5 shrink-0 rounded bg-muted px-1.5 text-[12px]">{error.celda}</code> : null}
                    <span>{error.mensaje}</span>
                  </li>
                ))}
              </ul>
              {preview.errores.length > MAX_SHOWN ? <p className="text-[13px] text-muted-foreground">…y {preview.errores.length - MAX_SHOWN} más. Corrige estas primero.</p> : null}
            </>
          ) : preview.sin_cambios ? (
            <p className="text-sm text-muted-foreground">No hay nada que aplicar: todos los importes coinciden con los de tu plan.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-max text-sm">
                  <caption className="sr-only">Filas que cambian con la tabla subida</caption>
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th scope="col" className="py-1.5 pr-4 font-medium">
                        Concepto
                      </th>
                      <th scope="col" className="py-1.5 pr-4 font-medium">
                        Qué pasa
                      </th>
                      <th scope="col" className="py-1.5 text-right font-medium">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {changed.map((row) => (
                      <tr key={`${row.fila}-${row.nombre}`} className="border-b last:border-0 align-top">
                        <th scope="row" className="py-1.5 pr-4 text-left font-medium">
                          {row.nombre}
                          <span className="block text-xs font-normal text-muted-foreground">{row.tipo === "ventas" ? "Ventas" : "Gasto fijo"}</span>
                        </th>
                        <td className="py-1.5 pr-4">
                          <span className={cn("rounded-full border px-2 py-0.5 text-[12px] font-medium", row.accion === "crea" && "border-primary/40 text-primary")}>{ACTION_LABEL[row.accion]}</span>
                          {row.nota ? <span className="mt-1 block max-w-[48ch] text-xs text-muted-foreground">{row.nota}</span> : null}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">{formatEuros(row.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={apply}>
                  Aplicar estos cambios
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setPreview(null)}>
                  Cancelar
                </Button>
              </div>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
