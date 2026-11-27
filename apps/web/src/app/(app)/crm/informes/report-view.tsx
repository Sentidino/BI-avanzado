import { AiPanel } from "./ai-panel";
import { ReportCharts } from "./report-charts";
import { ReportTables } from "./report-tables";

import type { SavedReportAi } from "@/lib/crm-report-ai";
import { reportRefs } from "@/lib/crm-report-check";
import { chartsFor } from "@/lib/crm-report-charts";
import type { CrmReport, ReportParams } from "@/lib/crm-reports";
import { formatDate } from "@/lib/format";

function labels(report: CrmReport): Record<string, string> {
  const names: Record<string, string> = {};
  for (const table of report.tablas) {
    names[`tabla:${table.id}`] = `tabla «${table.titulo}»`;
    for (const row of table.filas) {
      if (typeof row.oportunidad_id === "number") names[`oportunidad:${row.oportunidad_id}`] = `oportunidad «${row.oportunidad ?? row.oportunidad_id}»`;
    }
  }
  for (const person of report.comerciales) names[`comercial:${person.id}`] = person.nombre;
  return Object.fromEntries(reportRefs(report).map((ref) => [ref, names[ref] ?? ref]));
}

/** Un informe comercial: alcance, lectura de Claude (al pedirla), tablas del motor y límites. */
export function ReportView({ report, params, saved }: { report: CrmReport; params: ReportParams | null; saved: SavedReportAi | null }) {
  const people = Object.fromEntries(report.comerciales.map((person) => [person.id, person.nombre]));
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <p className="max-w-[80ch] text-sm text-muted-foreground">
        Datos a {formatDate(report.corte)}. {report.alcance}
      </p>
      <AiPanel
        informe={report.informe}
        params={params}
        initial={saved}
        corte={report.corte}
        refLabels={labels(report)}
        people={people}
        disabled={report.evaluable === false ? "La comparación no es evaluable con estos cortes: no hay nada que comentar." : undefined}
      />
      <ReportCharts specs={chartsFor(report.informe, report.tablas)} />
      <ReportTables tables={report.tablas} exportPrefix={report.informe} />
      {report.limitaciones.length ? (
        <section aria-labelledby="limites" className="grid gap-1 text-sm text-muted-foreground">
          <h2 id="limites" className="text-sm font-semibold text-foreground">
            Límites del informe
          </h2>
          <ul className="list-disc space-y-1 pl-5">
            {report.limitaciones.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
