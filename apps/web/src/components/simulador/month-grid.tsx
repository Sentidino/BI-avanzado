"use client";

import { ChevronsRight, Divide, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { importTableAction, spreadAction, tableViewAction } from "@/app/(app)/simulador/[id]/asistente/actions";
import { Button } from "@/components/ui/button";
import { formatEuros, formatMonthYearShort } from "@/lib/format";
import {
  cellText,
  gridHeader,
  KIND_LABEL,
  monthLabel,
  parseClipboard,
  pasteBlock,
  type Grid,
  type ImportError,
  type TableRow,
  type TableView,
} from "@/lib/simulador-table";
import { toPlanJson, type PlanContent, type Reference } from "@/lib/simulador-wizard";
import { cn } from "@/lib/utils";

import { TableTools } from "./table-tools";
import { AmountField } from "./wizard-fields";

type Kind = "ventas" | "gastos";

type Props = {
  kind: Kind;
  plan: PlanContent;
  months: string[];
  edit: (producer: (plan: PlanContent) => PlanContent, key?: string) => void;
  touch: (keys: string[]) => void;
  reference: Reference | null;
  canEdit: boolean;
};

const BLOCK = { ventas: "ventas", gastos: "gastos_fijos" } as const;

/** Las claves de origen de los elementos que han cambiado, para marcarlos como «tuyos». */
function originKeys(plan: PlanContent, changed: { tipo: Kind; nombre: string }[]): string[] {
  const keys: string[] = [];
  for (const { tipo, nombre } of changed) {
    const list: { id: string; nombre: string }[] = tipo === "ventas" ? plan.ventas : plan.gastos_fijos;
    const found = list.find((item) => item.nombre.trim().toLowerCase() === nombre.trim().toLowerCase());
    if (found) keys.push(`${BLOCK[tipo]}.${found.id}`);
  }
  return keys;
}

/**
 * Las ventas o los gastos fijos mes a mes, en una rejilla. Cada cambio se manda al motor, que valida
 * la tabla entera con su propio análisis de importes y devuelve un mensaje por celda mala; solo si no
 * hay errores se aplica al plan, igual que si se hubiera tecleado. Ningún importe se interpreta aquí.
 */
export function MonthGrid({ kind, plan, months, edit, touch, reference, canEdit }: Props) {
  const [view, setView] = useState<TableView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cells, setCells] = useState<string[][]>([]);
  const [totals, setTotals] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<ImportError[]>([]);
  const [status, setStatus] = useState<"idle" | "pendiente" | "revisando">("idle");
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  const [spreadRow, setSpreadRow] = useState<number | null>(null);
  const [referenceView, setReferenceView] = useState<TableView | null>(null);
  const rows: TableRow[] = useMemo(() => view?.filas.filter((row) => row.tipo === kind) ?? [], [view, kind]);

  const planRef = useRef(plan);
  const cellsRef = useRef(cells);
  const rowsRef = useRef(rows);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputs = useRef<Map<string, HTMLInputElement>>(new Map());
  useEffect(() => {
    planRef.current = plan;
    cellsRef.current = cells;
    rowsRef.current = rows;
  });

  const load = useCallback(
    async (current: PlanContent) => {
      const response = await tableViewAction({ plan: toPlanJson(current) });
      if (!response.ok) return setLoadError(response.error);
      const mine = response.data.filas.filter((row) => row.tipo === kind);
      setLoadError(null);
      setView(response.data);
      setCells(mine.map((row) => row.valores.map(cellText)));
      setTotals(Object.fromEntries(mine.map((row) => [row.id, row.total])));
      setNotes({});
      setErrors([]);
    },
    [kind],
  );
  useEffect(() => {
    void load(planRef.current);
  }, [load]);

  const commit = useCallback(async () => {
    timer.current = null;
    const grid = cellsRef.current;
    const current = rowsRef.current;
    setStatus("revisando");
    const filas: Grid = [gridHeader(months), ...current.map((row, r) => [KIND_LABEL[row.tipo], row.nombre, ...(grid[r] ?? [])])];
    const response = await importTableAction({ plan: toPlanJson(planRef.current), filas });
    setStatus("idle");
    if (!response.ok) return setErrors([{ fila: null, columna: null, celda: null, mes: null, mensaje: response.error }]);
    const result = response.data;
    setErrors(result.errores);
    if (result.errores.length > 0) return; // con un error no se aplica nada: el plan sigue como estaba
    const nextTotals: Record<string, string> = {};
    const nextNotes: Record<string, string> = {};
    for (const row of result.filas) {
      const meta = current[row.fila - 2];
      if (!meta) continue;
      nextTotals[meta.id] = row.total;
      if (row.nota) nextNotes[meta.id] = row.nota;
    }
    setTotals((previous) => ({ ...previous, ...nextTotals }));
    setNotes(nextNotes);
    if (result.aplicable && result.plan) {
      const next = result.plan;
      edit(() => next);
      touch(originKeys(next, result.filas.filter((row) => row.accion !== "sin_cambios").map((row) => ({ tipo: row.tipo, nombre: row.nombre }))));
    }
  }, [months, edit, touch]);
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });

  const schedule = () => {
    if (timer.current) clearTimeout(timer.current);
    setStatus("pendiente");
    timer.current = setTimeout(() => void commitRef.current(), 600);
  };
  // Al salir de la rejilla no se pierde lo que se estaba escribiendo.
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current);
        void commitRef.current();
      }
    },
    [],
  );

  const setRow = (r: number, values: string[]) => {
    setCells((previous) => previous.map((line, i) => (i === r ? values : line)));
    schedule();
  };
  const setCell = (r: number, c: number, value: string) => {
    setCells((previous) => previous.map((line, i) => (i === r ? line.map((cell, j) => (j === c ? value : cell)) : line)));
    schedule();
  };

  const onPaste = (event: React.ClipboardEvent<HTMLInputElement>, r: number, c: number) => {
    const block = parseClipboard(event.clipboardData.getData("text/plain"));
    if (block.length === 0 || (block.length === 1 && block[0]?.length === 1)) return; // una sola celda: pega como siempre
    event.preventDefault();
    const out = pasteBlock(cellsRef.current, block, r, c);
    setCells(out.cells);
    setPasteNote(out.ignored > 0 ? `Se han dejado fuera ${out.ignored} ${out.ignored === 1 ? "celda" : "celdas"} que no caben en la tabla.` : null);
    schedule();
  };

  // Como en una hoja de cálculo: flechas arriba y abajo e Intro cambian de fila. Intro no debe
  // «avanzar de paso» (lo haría el formulario del asistente), así que aquí no envía nada.
  const onKey = (event: React.KeyboardEvent<HTMLInputElement>, r: number, c: number) => {
    if (event.key === "Enter") event.preventDefault();
    const delta = event.key === "ArrowDown" || event.key === "Enter" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (delta === 0) return;
    const next = inputs.current.get(`${r + delta}:${c}`);
    if (next) {
      event.preventDefault();
      next.focus();
      next.select();
    }
  };

  const openSpread = async (r: number) => {
    setSpreadRow((open) => (open === r ? null : r));
    if (reference && !referenceView) {
      const response = await tableViewAction({ plan: toPlanJson(reference.plan) });
      if (response.ok) setReferenceView(response.data);
    }
  };

  if (loadError) {
    return (
      <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        {loadError}
      </p>
    );
  }
  if (!view) return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Cargando la tabla…</p>;

  const cellErrors = new Map<string, string>();
  const general: ImportError[] = [];
  for (const error of errors) {
    if (error.fila !== null && error.columna !== null && error.fila >= 2 && error.columna >= 3) cellErrors.set(`${error.fila - 2}:${error.columna - 3}`, error.mensaje);
    else general.push(error);
  }

  return (
    <div className="grid gap-4">
      <TableTools
        plan={plan}
        view={view}
        disabled={!canEdit}
        onApply={(next, changed) => {
          edit(() => next);
          touch(originKeys(next, changed));
          void load(next);
        }}
      />

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          {kind === "ventas" ? "Todavía no hay líneas de ventas: añádelas en el formulario o sube una tabla." : "Todavía no hay gastos fijos: añádelos en el formulario o sube una tabla."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full min-w-max border-collapse text-sm">
            <caption className="sr-only">{kind === "ventas" ? "Ventas de cada línea, mes a mes" : "Gastos fijos, mes a mes"}. Con las flechas arriba y abajo cambias de fila.</caption>
            <thead>
              <tr className="border-b bg-muted/40 text-left text-[12px] text-muted-foreground">
                <th scope="col" className="sticky left-0 z-[1] bg-muted/40 px-3 py-2 font-medium">
                  Concepto
                </th>
                {months.map((month) => (
                  <th key={month} scope="col" title={monthLabel(month)} className="px-1 py-2 text-right font-medium">
                    {formatMonthYearShort(month)}
                  </th>
                ))}
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Total
                </th>
                <th scope="col" className="px-2 py-2">
                  <span className="sr-only">Acciones de la fila</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <FragmentRow key={row.id}>
                  <tr className="border-b last:border-0">
                    <th scope="row" className="sticky left-0 z-[1] max-w-[14rem] truncate bg-card px-3 py-1.5 text-left font-medium" title={row.nombre}>
                      {row.nombre}
                    </th>
                    {(cells[r] ?? []).map((value, c) => {
                      const error = cellErrors.get(`${r}:${c}`);
                      return (
                        <td key={months[c]} className="px-0.5 py-1">
                          <input
                            ref={(node) => {
                              if (node) inputs.current.set(`${r}:${c}`, node);
                              else inputs.current.delete(`${r}:${c}`);
                            }}
                            type="text"
                            inputMode="decimal"
                            value={value}
                            readOnly={!canEdit}
                            aria-label={`${row.nombre}, ${monthLabel(months[c] as string)}`}
                            aria-invalid={error ? true : undefined}
                            title={error}
                            onChange={(event) => setCell(r, c, event.target.value)}
                            onPaste={(event) => onPaste(event, r, c)}
                            onKeyDown={(event) => onKey(event, r, c)}
                            className={cn("h-9 w-[5.5rem] rounded-md border border-transparent bg-transparent px-2 text-right text-[13px] tabular-nums outline-none hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50", error && "border-destructive bg-destructive/5")}
                          />
                        </td>
                      );
                    })}
                    <td className="whitespace-nowrap px-3 py-1.5 text-right font-medium tabular-nums">{formatEuros(totals[row.id] ?? row.total)}</td>
                    <td className="whitespace-nowrap px-2 py-1">
                      {canEdit ? (
                        <div className="flex gap-0.5">
                          <Button type="button" variant="ghost" size="sm" aria-label={`Copiar el primer mes de ${row.nombre} al resto`} title="Copiar el primer mes al resto" onClick={() => setRow(r, (cells[r] ?? []).map(() => cells[r]?.[0] ?? ""))}>
                            <ChevronsRight aria-hidden />
                          </Button>
                          <Button type="button" variant="ghost" size="sm" aria-label={`Repartir un total anual de ${row.nombre} entre los meses`} aria-expanded={spreadRow === r} title="Repartir un total entre los meses" onClick={() => void openSpread(r)}>
                            <Divide aria-hidden />
                          </Button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                  {spreadRow === r ? (
                    <tr className="border-b bg-muted/30">
                      <td colSpan={months.length + 3} className="px-3 py-3">
                        <SpreadForm
                          name={row.nombre}
                          months={months.length}
                          weights={referenceWeights(referenceView, row)}
                          onDone={(values) => {
                            setRow(r, values.map(cellText));
                            setSpreadRow(null);
                          }}
                          onCancel={() => setSpreadRow(null)}
                        />
                      </td>
                    </tr>
                  ) : null}
                </FragmentRow>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="grid gap-1.5 text-[13px]" aria-live="polite">
        {status !== "idle" ? <p className="text-muted-foreground">{status === "pendiente" ? "Cambios sin revisar…" : "Revisando la tabla con el motor…"}</p> : null}
        {pasteNote ? <p className="text-muted-foreground">{pasteNote}</p> : null}
        {Object.entries(notes).map(([id, note]) => (
          <p key={id} className="text-muted-foreground">
            <strong className="font-medium text-foreground">{rows.find((row) => row.id === id)?.nombre}: </strong>
            {note}
          </p>
        ))}
      </div>

      {errors.length > 0 ? (
        <div role="alert" aria-label="Errores de la tabla" className="grid gap-1.5 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <p className="font-medium">Hay celdas que no se pueden guardar todavía; el plan sigue como estaba:</p>
          <ul className="grid gap-1.5">
            {[...general, ...errors.filter((error) => !general.includes(error))].slice(0, 20).map((error) => (
              <li key={`${error.celda ?? "x"}-${error.mensaje}`} className="flex items-start gap-2">
                {error.celda ? <code className="mt-0.5 shrink-0 rounded bg-background px-1.5 text-[12px]">{error.celda}</code> : null}
                <span>{error.mensaje}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/** Un par de filas hermanas dentro de un `<tbody>`. */
function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** Las ventas (o gastos) reales de cada mes del año pasado de la misma línea, para repartir con su forma. */
function referenceWeights(view: TableView | null, row: TableRow): string[] | null {
  if (!view) return null;
  const match = view.filas.find((r) => r.tipo === row.tipo && (r.id === row.id || r.nombre.trim().toLowerCase() === row.nombre.trim().toLowerCase()));
  return match ? match.valores : null;
}

function SpreadForm({ name, months, weights, onDone, onCancel }: { name: string; months: number; weights: string[] | null; onDone: (values: string[]) => void; onCancel: () => void }) {
  const [total, setTotal] = useState<string | undefined>("0.00");
  const [mode, setMode] = useState<"igual" | "estacionalidad">("igual");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const response = await spreadAction({ total: total ?? "0.00", meses: months, pesos: mode === "estacionalidad" ? weights : null });
    setBusy(false);
    if (!response.ok) return setError(response.error);
    onDone(response.data);
  };
  return (
    <div
      className="grid gap-3"
      role="group"
      aria-label={`Repartir un total anual de ${name}`}
      onKeyDown={(event) => {
        // Intro aquí reparte; no debe enviar el formulario del asistente ni pasar de paso.
        if (event.key === "Enter" && event.target instanceof HTMLInputElement && event.target.type === "text") {
          event.preventDefault();
          void submit();
        }
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <AmountField label={`Total de ${name} en los ${months} meses`} value={total} onChange={setTotal} hint="Se reparte sin perder ni un céntimo." />
        <fieldset className="grid content-start gap-1.5">
          <legend className="text-sm font-medium">¿Cómo se reparte?</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name={`reparto-${name}`} checked={mode === "igual"} onChange={() => setMode("igual")} />A partes iguales
          </label>
          <label className={cn("flex items-center gap-2 text-sm", !weights && "text-muted-foreground")}>
            <input type="radio" name={`reparto-${name}`} checked={mode === "estacionalidad"} disabled={!weights} onChange={() => setMode("estacionalidad")} />
            Con la estacionalidad del año pasado
          </label>
          {!weights ? <p className="text-xs text-muted-foreground">No hay una línea con ese nombre en tus datos reales de Odoo.</p> : null}
        </fieldset>
      </div>
      {error ? (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={() => void submit()} disabled={busy}>
          Repartir
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
