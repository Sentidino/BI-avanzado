import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { alertAudience } from "@/lib/crm-alerts";
import { getCallOptions } from "@/lib/crm-call";
import { latestReportAi } from "@/lib/crm-report-ai";
import { getCrmReport, paramsKey, reportAccess } from "@/lib/crm-reports";
import { query } from "@/lib/db";
import { attempt } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";

import { REPORTS } from "../catalog";
import { ReportView } from "../report-view";
import { Restricted } from "../restricted";
import { PrefForm } from "./pref-form";

export const metadata: Metadata = { title: "Qué seguimiento corresponde hoy" };
// Claude puede tardar: la acción de la lectura se ejecuta en esta ruta.
export const maxDuration = 120;

async function Report() {
  const user = await getCurrentUser();
  const access = await reportAccess("seguimiento");
  if (!access.ok) return <Restricted message={access.message} />;
  await noteReportView(user, "crm-informe-seguimiento", {});
  const loaded = await attempt(Promise.all([getCrmReport(user.tenantId, "seguimiento"), getCallOptions(user.tenantId, await alertAudience())]));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={REPORTS.seguimiento.href} />;
  const [report, options] = loaded.data;
  const [saved, prefs] = await Promise.all([
    latestReportAi(user.tenantId, "seguimiento", paramsKey(report)),
    query<{ id: number; no_contactar: boolean; canal: string }>(`SELECT oportunidad_id::int AS id, no_contactar, canal FROM crm_followup_prefs WHERE tenant_id = $1`, [user.tenantId]),
  ]);
  const byId = new Map(prefs.map((pref) => [pref.id, pref]));
  return (
    <div className="grid min-w-0 gap-8 [&>*]:min-w-0">
      <ReportView report={report} params={null} saved={saved} />
      <section aria-labelledby="preferencias" className="grid gap-3">
        <SectionTitle
          id="preferencias"
          title="Preferencias de contacto"
          lead="Si un cliente pide que no se le contacte, o solo por un canal, regístralo aquí: el informe deja de recordarlo o usa ese canal. Se guarda en la app; Odoo no se toca."
        />
        {/* Solo las oportunidades que este usuario puede ver. */}
        <PrefForm
          options={options.map((option) => ({
            id: option.id,
            label: [option.nombre ?? `Oportunidad n.º ${option.id}`, option.empresa ?? "sin cuenta", option.comercial ?? "sin comercial"].join(" · "),
            noContactar: byId.get(option.id)?.no_contactar ?? false,
            canal: byId.get(option.id)?.canal ?? "cualquiera",
          }))}
        />
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title={REPORTS.seguimiento.title} lead={REPORTS.seguimiento.lead} />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Report />
      </Suspense>
    </div>
  );
}
