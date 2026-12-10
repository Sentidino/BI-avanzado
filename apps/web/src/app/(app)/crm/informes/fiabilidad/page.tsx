import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { latestReportAi } from "@/lib/crm-report-ai";
import { getCrmReport, paramsKey, reportAccess } from "@/lib/crm-reports";
import { attempt } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";

import { REPORTS } from "../catalog";
import { ReportView } from "../report-view";
import { Restricted } from "../restricted";

export const metadata: Metadata = { title: "Fiabilidad del forecast" };
// Claude puede tardar: la acción de la lectura se ejecuta en esta ruta.
export const maxDuration = 120;

async function Report() {
  const user = await getCurrentUser();
  const access = await reportAccess("fiabilidad");
  if (!access.ok) return <Restricted message={access.message} />;
  await noteReportView(user, "crm-informe-fiabilidad", {});
  const loaded = await attempt(getCrmReport(user.tenantId, "fiabilidad"));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={REPORTS.fiabilidad.href} />;
  const saved = await latestReportAi(user.tenantId, "fiabilidad", paramsKey(loaded.data));
  return <ReportView report={loaded.data} params={null} saved={saved} />;
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title={REPORTS.fiabilidad.title} lead={REPORTS.fiabilidad.lead} />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Report />
      </Suspense>
    </div>
  );
}
