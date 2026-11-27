"use client";

import { ChartCard } from "@/components/cashflow/chart-card";
import { BoxChart, ForecastChart, HeatChart } from "@/components/crm/charts";
import type { ChartSpec } from "@/lib/crm-report-charts";

/** Gráficas de un informe comercial. Cada una trae su tabla alternativa en el botón «Tabla». */
export function ReportCharts({ specs }: { specs: ChartSpec[] }) {
  if (specs.length === 0) return null;
  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-2 [&>*]:min-w-0">
      {specs.map((spec) => (
        <ChartCard
          key={spec.id}
          title={spec.title}
          description={spec.description}
          table={spec.table}
          className={spec.kind === "forecast" ? "lg:col-span-2" : undefined}
        >
          {spec.kind === "forecast" ? <ForecastChart windows={spec.windows} /> : null}
          {spec.kind === "box" ? <BoxChart rows={spec.rows} unit={spec.unit} /> : null}
          {spec.kind === "heat" ? <HeatChart days={spec.days} slots={spec.slots} cells={spec.cells} max={spec.max} /> : null}
        </ChartCard>
      ))}
    </div>
  );
}
