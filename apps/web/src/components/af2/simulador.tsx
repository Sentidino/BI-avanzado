"use client";

import { useMemo, useState } from "react";

import { PackageChartCard } from "@/components/af2/package-view";
import { Button } from "@/components/ui/button";
import { simulateAnalysis, type SimulationResult } from "@/app/(app)/analisis-financiero/actions";
import { comparison, cobrosMovibles, MAX_MOVES, type MoveDraft } from "@/lib/af2-simulador";
import { mainChart, type Af2Package } from "@/lib/af2-package";
import { weeks } from "@/lib/af2-conversation";
import { formatEurosExact } from "@/lib/format";
import { cn } from "@/lib/utils";

type Row = { clave: string; semana: string; importe: string };

const EMPTY: Row = { clave: "", semana: "", importe: "" };
const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * Simulador de cobros: mover uno o varios a otra semana y ver cómo cambia el colchón. Es una copia:
 * Odoo y el análisis abierto no cambian; el escenario con el cambio se pide al motor del mismo corte.
 */
export function Simulador({ pkg }: { pkg: Af2Package }) {
  const cobros = useMemo(() => cobrosMovibles(pkg), [pkg]);
  const list = useMemo(() => weeks(pkg), [pkg]);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([EMPTY]);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<SimulationResult | null>(null);

  const update = (index: number, change: Partial<Row>) => setRows((previous) => previous.map((row, position) => (position === index ? { ...row, ...change } : row)));

  const submit = async () => {
    setPending(true);
    setMessage(null);
    const drafts: MoveDraft[] = rows.map((row) => ({ clave: row.clave, semanaDestino: Number(row.semana), importe: row.importe.trim() === "" ? null : row.importe }));
    const outcome = await simulateAnalysis(pkg.run_id, drafts);
    setPending(false);
    if (!outcome.ok) {
      setResult(null);
      setMessage(outcome.message);
      return;
    }
    setResult(outcome);
  };

  const simPkg: Af2Package | null = result?.ok
    ? { ...result.sim, series: result.sim.series.map((item) => (item.escenario === "downside" ? { ...item, escenario: "simulado", etiqueta: "Con el cambio" } : item)) }
    : null;
  const chart = result?.ok ? mainChart(result.sim) : undefined;

  return (
    <section aria-labelledby="simulador-titulo" className="grid min-w-0 gap-4 rounded-xl border bg-card p-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-[62ch]">
          <h2 id="simulador-titulo" className="text-base font-semibold tracking-tight">
            Simular un cobro
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Mueve un cobro a otra semana y mira cómo cambia el colchón. Es una copia: Odoo y este análisis no cambian.</p>
        </div>
        <Button type="button" size="sm" variant="outline" aria-expanded={open} aria-controls="simulador-form" onClick={() => setOpen((value) => !value)}>
          {open ? "Cerrar" : "Simular"}
        </Button>
      </header>

      {open ? (
        <div id="simulador-form" className="grid min-w-0 gap-4">
          {cobros.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay cobros previstos en estas 13 semanas que se puedan mover en este análisis.</p>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
              className="grid gap-4"
            >
              {rows.map((row, index) => {
                const cobro = cobros.find((item) => item.clave === row.clave);
                return (
                  <fieldset key={index} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
                    <legend className="px-1 text-[13px] font-medium">Movimiento {index + 1}</legend>
                    <label className="grid min-w-0 gap-1 text-[13px] font-medium">
                      Cobro
                      <select className={field} value={row.clave} required onChange={(event) => update(index, { clave: event.target.value, semana: row.semana === "" || Number(row.semana) === cobros.find((item) => item.clave === event.target.value)?.semana ? "" : row.semana })}>
                        <option value="">Elige un cobro</option>
                        {cobros.map((item) => (
                          <option key={item.clave} value={item.clave}>
                            {item.concepto} · {formatEurosExact(item.importe)} · semana {item.semana}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1 text-[13px] font-medium">
                      Pasarlo a la semana
                      <select className={field} value={row.semana} required disabled={!cobro} onChange={(event) => update(index, { semana: event.target.value })}>
                        <option value="">Elige semana</option>
                        {list
                          .filter((item) => item.index + 1 !== cobro?.semana)
                          .map((item) => (
                            <option key={item.index} value={item.index + 1}>
                              {item.label}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="grid min-w-0 gap-1 text-[13px] font-medium">
                      Cantidad a mover (€)
                      <input className={field} inputMode="decimal" placeholder="Todo el cobro" value={row.importe} onChange={(event) => update(index, { importe: event.target.value })} />
                    </label>
                    {rows.length > 1 ? (
                      <Button type="button" size="sm" variant="ghost" onClick={() => setRows((previous) => previous.filter((_, position) => position !== index))}>
                        Quitar<span className="sr-only"> movimiento {index + 1}</span>
                      </Button>
                    ) : null}
                  </fieldset>
                );
              })}
              <div className="flex flex-wrap items-center justify-between gap-3">
                {rows.length < MAX_MOVES ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setRows((previous) => [...previous, EMPTY])}>
                    Añadir otro movimiento
                  </Button>
                ) : (
                  <span className="text-[13px] text-muted-foreground">Como máximo {MAX_MOVES} movimientos.</span>
                )}
                <Button type="submit" size="sm" disabled={pending || rows.some((row) => row.clave === "" || row.semana === "")} aria-busy={pending}>
                  {pending ? "Calculando…" : "Ver el efecto"}
                </Button>
              </div>
            </form>
          )}
          <p role="status" className={cn("text-[13px]", message ? "text-destructive" : "text-muted-foreground")}>
            {message ?? ""}
          </p>
        </div>
      ) : null}

      {result?.ok && simPkg && chart ? (
        <div className="grid min-w-0 gap-4 border-t pt-4" aria-label="Resultado de la simulación">
          <div className="grid gap-2">
            <h3 className="text-sm font-semibold">Movimientos simulados</h3>
            <ol className="grid list-decimal gap-1 pl-5 text-[15px]">
              {result.textos.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
          </div>
          <div className="overflow-x-auto">
            <table className="tabular w-full min-w-max text-sm">
              <caption className="mb-2 text-left text-[13px] text-muted-foreground">Sin el cambio y con el cambio, del mismo corte</caption>
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">
                    Medida
                  </th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">
                    Sin el cambio
                  </th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">
                    Con el cambio
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {comparison(result.sim).map((row) => (
                  <tr key={row.label}>
                    <th scope="row" className="py-2 pr-4 text-left font-normal">
                      {row.label}
                    </th>
                    <td className="py-2 pr-4 text-right">{row.base}</td>
                    <td className="py-2 pr-4 text-right">{row.simulado}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PackageChartCard pkg={simPkg} chart={chart} description="Línea sin el cambio y línea con el cambio. Las dos son previsiones, no datos reales." />
          {result.sim.limitaciones.length ? (
            <ul className="grid list-disc gap-1 pl-5 text-[13px] text-muted-foreground">
              {result.sim.limitaciones.map((limit) => (
                <li key={`${limit.codigo}-${limit.detalle ?? ""}`}>{limit.mensaje}</li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-muted-foreground">Esto no se guarda en el análisis ni cambia Odoo.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setResult(null)}>
              Quitar la simulación
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
