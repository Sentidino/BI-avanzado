import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { latestReportAi } from "@/lib/crm-report-ai";
import { canSeeDirectionReports, getCrmReport, paramsKey } from "@/lib/crm-reports";
import { attempt } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";

import { ReportView } from "../report-view";
import { Restricted } from "../restricted";

export const metadata: Metadata = { title: "Dirección comercial" };
// Claude puede tardar: la acción de la lectura se ejecuta en esta ruta.
export const maxDuration = 120;

async function Report() {
  const user = await getCurrentUser();
  if (!(await canSeeDirectionReports())) return <Restricted />;
  await noteReportView(user, "crm-informe-direccion", {});
  const loaded = await attempt(getCrmReport(user.tenantId, "direccion"));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/crm/informes/direccion" />;
  const saved = await latestReportAi(user.tenantId, "direccion", paramsKey(loaded.data));
  return <ReportView report={loaded.data} params={null} saved={saved} />;
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Dirección comercial" lead="¿Quién tiene cobertura suficiente y qué decisión necesita dirección esta semana?" />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Report />
      </Suspense>
    </div>
  );
}
