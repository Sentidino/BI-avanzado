"use client";

import { useState } from "react";

import { PackageChartCard } from "@/components/af2/package-view";
import { ConversationPanel } from "@/components/af2/conversation";
import { Simulador } from "@/components/af2/simulador";
import { weekValue, weeks } from "@/lib/af2-conversation";
import type { Explanation } from "@/lib/af2-explanation";
import type { Af2Chart, Af2Package } from "@/lib/af2-package";
import type { Statement } from "@/lib/af2";
import { formatDate } from "@/lib/format";

/**
 * Gráfica a la izquierda y conversación a la derecha, sobre el mismo análisis. Elegir una semana
 * (clic en la gráfica o en la lista) la marca en las dos.
 */
export function TreasuryWorkspace({
  pkg,
  chart,
  explanation,
  statements,
  description,
}: {
  pkg: Af2Package;
  chart: Af2Chart;
  explanation: Explanation | null;
  statements: Statement[];
  description?: React.ReactNode;
}) {
  const list = weeks(pkg);
  const [selected, setSelected] = useState<number | null>(null);
  const week = selected === null ? null : (list[selected] ?? null);
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] lg:items-start [&>*]:min-w-0">
      <div className="grid min-w-0 gap-4">
        {list.length ? (
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="semana-elegida" className="text-[13px] font-medium">
              Semana del análisis
            </label>
            <select
              id="semana-elegida"
              value={selected === null ? "" : String(selected)}
              onChange={(event) => setSelected(event.target.value === "" ? null : Number(event.target.value))}
              className="h-9 rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="">Ninguna</option>
              {list.map((item) => (
                <option key={item.index} value={item.index}>
                  {item.label}, hasta el {formatDate(item.date)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <PackageChartCard pkg={pkg} chart={chart} description={description} selected={selected ?? undefined} onSelect={setSelected} />
        {week ? (
          <dl aria-label={`Valores de ${week.label}`} className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
            <div>
              <dt className="text-[13px] text-muted-foreground">Caja antes de financiación</dt>
              <dd className="tabular mt-1 text-lg font-semibold">{weekValue(pkg, week.index, "caja_base")}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">Colchón sobre la reserva</dt>
              <dd className="tabular mt-1 text-lg font-semibold">{weekValue(pkg, week.index)}</dd>
            </div>
          </dl>
        ) : null}
        <Simulador pkg={pkg} />
      </div>
      <ConversationPanel pkg={pkg} explanation={explanation} week={week} onClearWeek={() => setSelected(null)} statements={statements} className="lg:sticky lg:top-4" />
    </div>
  );
}
