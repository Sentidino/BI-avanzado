import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { isPreset, PeriodLinks } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { latestReportAi } from "@/lib/crm-report-ai";
import { getCrmReport, isPeriodReport, paramsKey, PERIOD_REPORTS, reportAccess, type PeriodReportId } from "@/lib/crm-reports";
import { attempt } from "@/lib/engine";
import { presetRange, todayInMadrid, type PresetId } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";

import { REPORTS } from "../catalog";
import { ReportView } from "../report-view";
import { Restricted } from "../restricted";

// Claude puede tardar: la acción de la lectura se ejecuta en esta ruta.
export const maxDuration = 120;

/** Los cuatro informes de periodo se conocen al compilar; cualquier otro nombre no existe. */
export function generateStaticParams() {
  return PERIOD_REPORTS.map((informe) => ({ informe }));
}

type Props = { params: Promise<{ informe: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { informe } = await params;
  return { title: isPeriodReport(informe) ? REPORTS[informe].title : "Informe comercial" };
}

async function Report({ informe, searchParams }: { informe: PeriodReportId; searchParams: Props["searchParams"] }) {
  const [user, raw] = await Promise.all([getCurrentUser(), searchParams]);
  const access = await reportAccess(informe);
  if (!access.ok) return <Restricted message={access.message} />;
  const preset: PresetId = isPreset(raw.periodo) ? raw.periodo : "trimestre";
  await noteReportView(user, `crm-informe-${informe}`, raw);
  const period = presetRange(preset, todayInMadrid());
  const path = REPORTS[informe].href;
  const loaded = await attempt(getCrmReport(user.tenantId, informe, period));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={path} />;
  const saved = await latestReportAi(user.tenantId, informe, paramsKey(loaded.data));
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <PeriodLinks path={path} current={preset} />
      <ReportView report={loaded.data} params={period} saved={saved} />
    </div>
  );
}

export default async function Page({ params, searchParams }: Props) {
  const { informe } = await params;
  if (!isPeriodReport(informe)) notFound();
  const meta = REPORTS[informe];
  return (
    <div className="grid gap-6">
      <PageHeader title={meta.title} lead={meta.lead} />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Report informe={informe} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
