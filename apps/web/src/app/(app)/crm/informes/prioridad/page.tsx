import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { latestReportAi } from "@/lib/crm-report-ai";
import { getCrmReport, paramsKey, reportAccess } from "@/lib/crm-reports";
import { query } from "@/lib/db";
import { attempt } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";

import { REPORTS } from "../catalog";
import { ReportView } from "../report-view";
import { Restricted } from "../restricted";
import { FactForm } from "./fact-form";

export const metadata: Metadata = { title: "A qué leads dedicar tiempo esta semana" };
// Claude puede tardar: la acción de la lectura se ejecuta en esta ruta.
export const maxDuration = 120;

async function Report() {
  const user = await getCurrentUser();
  const access = await reportAccess("prioridad");
  if (!access.ok) return <Restricted message={access.message} />;
  await noteReportView(user, "crm-informe-prioridad", {});
  const loaded = await attempt(getCrmReport(user.tenantId, "prioridad"));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={REPORTS.prioridad.href} />;
  const report = loaded.data;
  const [saved, facts] = await Promise.all([
    latestReportAi(user.tenantId, "prioridad", paramsKey(report)),
    query<{ id: number; plantilla: number | null; sector: string | null; zona: string | null }>(`SELECT oportunidad_id::int AS id, plantilla, sector, zona FROM crm_account_facts WHERE tenant_id = $1`, [user.tenantId]),
  ]);
  const byId = new Map(facts.map((fact) => [fact.id, fact]));
  // Solo las cuentas de la cola de este usuario.
  const queue = report.tablas.find((table) => table.id === "cola")?.filas ?? [];
  const options = queue.flatMap((row) => {
    const id = row.oportunidad_id;
    if (typeof id !== "number") return [];
    const fact = byId.get(id);
    return [{ id, label: `${typeof row.cuenta === "string" ? row.cuenta : `Cuenta n.º ${id}`} · ${typeof row.comercial === "string" ? row.comercial : "sin asignar"}`, plantilla: fact?.plantilla?.toString() ?? "", sector: fact?.sector ?? "", zona: fact?.zona ?? "" }];
  });
  return (
    <div className="grid min-w-0 gap-8 [&>*]:min-w-0">
      <ReportView report={report} params={null} saved={saved} />
      <section aria-labelledby="datos-cuenta" className="grid gap-3">
        <SectionTitle
          id="datos-cuenta"
          title="Datos de la cuenta"
          lead="Si Odoo no tiene el sector, la zona o la plantilla de una cuenta, regístralos aquí para poder valorar su encaje. Se guardan en la app; Odoo no se toca."
        />
        <FactForm options={options} />
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title={REPORTS.prioridad.title} lead={REPORTS.prioridad.lead} />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Report />
      </Suspense>
    </div>
  );
}
