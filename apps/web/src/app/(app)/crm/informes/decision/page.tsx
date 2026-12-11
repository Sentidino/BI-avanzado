import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import { PhoneCall } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { money } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { alertAudience } from "@/lib/crm-alerts";
import { getCallOptions } from "@/lib/crm-call";
import { getDealMap } from "@/lib/crm-decision";
import { latestReportAi } from "@/lib/crm-report-ai";
import { getCrmReport, paramsKey, reportAccess } from "@/lib/crm-reports";
import { attempt } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";

import { Picker } from "../../llamada/picker";
import { REPORTS } from "../catalog";
import { ReportView } from "../report-view";
import { Restricted } from "../restricted";
import { MapForm } from "./map-form";

export const metadata: Metadata = { title: "A quién falta incorporar para cerrar" };
// Claude puede tardar: la acción de la lectura se ejecuta en esta ruta.
export const maxDuration = 120;

async function Detail({ tenantId, op }: { tenantId: string; op: number }) {
  const loaded = await attempt(getCrmReport(tenantId, "decision", { oportunidad: op }));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={`${REPORTS.decision.href}?op=${op}`} />;
  const report = loaded.data;
  if (report.evaluable === false) {
    return <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Esa oportunidad no existe, está cerrada o no es de tu cartera. Elige otra en la lista.</p>;
  }
  const [saved, map] = await Promise.all([latestReportAi(tenantId, "decision", paramsKey(report)), getDealMap(tenantId, op)]);
  return (
    <div className="grid min-w-0 gap-8 [&>*]:min-w-0">
      <ReportView report={report} params={{ oportunidad: op }} saved={saved} />
      <Link href={`/crm/llamada?op=${op}`} className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline">
        <PhoneCall aria-hidden className="size-4" />
        Preparar la llamada para esta oportunidad
      </Link>
      <section aria-labelledby="mapa" className="grid gap-3">
        <SectionTitle
          id="mapa"
          title="Lo que sabes de quién decide"
          lead="Registra lo que conste y márcalo como confirmado, pendiente o hipótesis. Para confirmar un papel hacen falta la persona y la fuente: un cargo no acredita autoridad de compra. Se guarda en la app; Odoo no se toca."
        />
        <MapForm key={op} oportunidad={op} initial={map} />
      </section>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: Promise<{ op?: string }> }) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  const access = await reportAccess("decision");
  if (!access.ok) return <Restricted message={access.message} />;
  const op = /^\d{1,12}$/.test(params.op ?? "") ? Number(params.op) : null;
  await noteReportView(user, "crm-informe-decision", op ? { oportunidad: String(op) } : {});
  const options = await attempt(getCallOptions(user.tenantId, await alertAudience()));
  if (!options.ok) return <DashboardError message={options.error} retryHref={REPORTS.decision.href} />;
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <div className="grid gap-1.5">
        <Picker
          options={options.data.map((option) => ({
            id: option.id,
            label: `${option.accion_hoy ? "● " : ""}${[option.nombre ?? `Oportunidad n.º ${option.id}`, option.etapa ?? "sin etapa", option.comercial ?? "sin comercial", option.importe === null ? "sin importe" : money(option.importe)].join(" · ")}`,
          }))}
          selected={op}
        />
        <p className="text-xs text-muted-foreground">{options.data.length === 0 ? "No hay oportunidades abiertas." : "Oportunidades abiertas. Con ● las que están en «Acción de hoy»."}</p>
      </div>
      {op ? (
        <Suspense key={op} fallback={<DashboardSkeleton />}>
          <Detail tenantId={user.tenantId} op={op} />
        </Suspense>
      ) : null}
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ op?: string }> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title={REPORTS.decision.title} lead={REPORTS.decision.lead} />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
