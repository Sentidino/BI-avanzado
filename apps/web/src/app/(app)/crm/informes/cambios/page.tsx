import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { latestReportAi } from "@/lib/crm-report-ai";
import { canSeeDirectionReports, getCrmReport, paramsKey, type ChangesParams } from "@/lib/crm-reports";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

import { ReportView } from "../report-view";
import { Restricted } from "../restricted";

export const metadata: Metadata = { title: "Qué ha cambiado en la previsión" };
export const maxDuration = 120;

type Search = { ventana?: string; a?: string; b?: string };
const isDate = (value: string | undefined): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const select = "h-9 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

async function Report({ searchParams }: { searchParams: Promise<Search> }) {
  const [user, search] = await Promise.all([getCurrentUser(), searchParams]);
  if (!(await canSeeDirectionReports())) return <Restricted />;
  const params: ChangesParams = {
    ventana: search.ventana === "trimestre" ? "trimestre" : "mes",
    ...(isDate(search.a) ? { semana_a: search.a } : {}),
    ...(isDate(search.b) ? { semana_b: search.b } : {}),
  };
  await noteReportView(user, "crm-informe-cambios", { ventana: params.ventana, a: params.semana_a, b: params.semana_b });
  const loaded = await attempt(getCrmReport(user.tenantId, "cambios", params));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/crm/informes/cambios" />;
  const report = loaded.data;
  const weeks = report.semanas ?? [];
  const saved = report.evaluable === false ? null : await latestReportAi(user.tenantId, "cambios", paramsKey(report));
  return (
    <div className="grid gap-6">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm font-medium">
          Periodo de cierre
          <select name="ventana" defaultValue={report.ventana ?? "mes"} className={select}>
            <option value="mes">Mes</option>
            <option value="trimestre">Trimestre</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Primer corte
          <select name="a" defaultValue={report.semana_a ?? ""} className={select}>
            {weeks.map((week) => (
              <option key={week} value={week}>
                Semana del {formatDate(week)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Segundo corte
          <select name="b" defaultValue={report.semana_b ?? ""} className={select}>
            {weeks.map((week) => (
              <option key={week} value={week}>
                Semana del {formatDate(week)}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline" size="sm" className="h-9">
          Comparar
        </Button>
      </form>
      <ReportView report={report} params={params} saved={saved} />
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Qué ha cambiado en la previsión" lead="Entre dos cortes semanales, para el mismo mes o trimestre de cierre. Cada oportunidad aporta su variación una sola vez." />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Report searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
