import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ExplanationPanel } from "@/components/af2/explanation";
import { FactTable, KeyFacts, PackageChartCard, PackageLimits, PackageMeta, StatusBadge } from "@/components/af2/package-view";
import { PinAnalysisButton } from "@/components/af2/pin-controls";
import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { analysisCompany, getAnalysisRun, getStoredExplanation, listAnalysisPins, runAnalysis, type StoredExplanation } from "@/lib/af2";
import { ANALYSES, mainChart, type Af2Package } from "@/lib/af2-package";
import { noteReportView } from "@/lib/audit";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

const TEMPLATE = "monthly_net_result";
const SPEC = ANALYSES[TEMPLATE];
const PATH = SPEC.href;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata: Metadata = { title: SPEC.titulo };

const CHART_NOTES: Record<string, string> = {
  net_result_by_month: "Resultado neto de cada uno de los últimos 12 meses cerrados. El mes en curso no cuenta hasta que cierre; un mes que el libro no cubre entero no se dibuja como cero.",
};

function Analysis({ pkg, canFix, explanation }: { pkg: Af2Package; canFix: boolean; explanation: StoredExplanation | null }) {
  const evidences = Object.fromEntries(pkg.evidencias.map((item) => [item.id, item.etiqueta]));
  const main = mainChart(pkg);
  const others = pkg.graficas.filter((chart) => chart.id !== main?.id);
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusBadge status={pkg.estado} />
        <PackageMeta pkg={pkg} />
      </div>
      <KeyFacts pkg={pkg} />
      {main ? <PackageChartCard pkg={pkg} chart={main} description={CHART_NOTES[main.id]} /> : null}
      <ExplanationPanel runId={pkg.run_id} explanation={explanation} evidences={evidences} headingId="explicacion" />
      <PackageLimits pkg={pkg} canFix={canFix} headingId="limites" />
      {others.map((chart) => (
        <PackageChartCard key={chart.id} pkg={pkg} chart={chart} description={CHART_NOTES[chart.id]} />
      ))}
      {pkg.hechos.length ? <FactTable pkg={pkg} headingId="cifras" /> : null}
      <p className="text-[13px] text-muted-foreground">
        Fuentes: {pkg.fuentes.join("; ")}. Ejecución {pkg.run_id.slice(0, 8)}, plantilla {pkg.plantilla} v{pkg.version_plantilla}.
      </p>
    </div>
  );
}

async function Body({ searchParams }: { searchParams: PageProps<"/analisis-financiero/salud">["searchParams"] }) {
  const user = await getCurrentUser();
  // «Análisis financiero II» es parte de Finanzas: sin ese módulo la página no existe.
  if (!user.modules.includes("finanzas")) notFound();
  const params = await searchParams;
  await noteReportView(user, "analisis-salud-empresa", params);
  const canFix = hasRole(user.role, "cliente_admin");
  const wanted = Array.isArray(params.ejecucion) ? params.ejecucion[0] : params.ejecucion;

  // Una ejecución guardada (la de una tarjeta de «Mi dashboard»): se enseña tal como se calculó.
  if (wanted) {
    if (!UUID.test(wanted)) notFound();
    const [stored, explanation] = await Promise.all([attempt(getAnalysisRun(user.tenantId, wanted)), attempt(getStoredExplanation(user.tenantId, wanted))]);
    if (!stored.ok) return <DashboardError message={stored.error} retryHref={PATH} />;
    if (stored.data.plantilla !== TEMPLATE) notFound();
    return (
      <>
        <PageHeader title={SPEC.titulo} lead={SPEC.pregunta} />
        <Alert>
          <AlertTitle>Estás viendo un análisis guardado</AlertTitle>
          <AlertDescription>
            <p>
              Es el de «{stored.data.perimetro.empresa}» con corte del {formatDate(stored.data.corte)}, tal como se calculó entonces. No cambia aunque cambien los datos.
            </p>
            <Button asChild size="sm" variant="outline" className="mt-2">
              <Link href={PATH}>Ver el análisis con los datos de hoy</Link>
            </Button>
          </AlertDescription>
        </Alert>
        <Analysis pkg={stored.data} canFix={canFix} explanation={explanation.ok ? explanation.data : null} />
      </>
    );
  }

  const loaded = await attempt(analysisCompany(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={PATH} />;
  const company = loaded.data;
  if (!company.ok) {
    return (
      <>
        <PageHeader title={SPEC.titulo} lead={SPEC.pregunta} />
        <Alert>
          <AlertTitle>{company.motivo === "elige_empresa" ? "Elige una empresa" : "Todavía no hay datos de Odoo"}</AlertTitle>
          <AlertDescription>
            {company.motivo === "elige_empresa"
              ? "La salud de la empresa se calcula por empresa. Elígela en el selector de la cabecera; con «Todas las empresas» no se puede calcular."
              : "Cuando termine la primera sincronización con Odoo podrás ver aquí la salud de tu empresa."}
          </AlertDescription>
        </Alert>
      </>
    );
  }

  const [run, pins] = await Promise.all([attempt(runAnalysis(user.tenantId, user.id, company.id, TEMPLATE)), attempt(listAnalysisPins(user.tenantId, user.id))]);
  if (!run.ok) {
    return (
      <>
        <PageHeader title={SPEC.titulo} lead={SPEC.pregunta} />
        <DashboardError message={run.error} retryHref={PATH} />
      </>
    );
  }
  // La explicación es de esta ejecución: si los datos han cambiado, no se enseña la de antes.
  const explanation = await attempt(getStoredExplanation(user.tenantId, run.data.run_id));
  // Una tarjeta por análisis y empresa con corte móvil y sin supuestos: si ya está, no se ofrece otra.
  const pinned = pins.ok && pins.data.some((pin) => pin.plantilla === TEMPLATE && pin.empresa_id === company.id && pin.definicion.cutoff.mode === "latest_valid_cutoff" && pin.definicion.query.assumption_set_version === "base");
  return (
    <>
      <PageHeader
        title={SPEC.titulo}
        lead={`${SPEC.pregunta} Resultado de los últimos meses cerrados, flujo de caja libre y el colchón más bajo de tesorería en las próximas 13 semanas.`}
        actions={
          pinned ? (
            <Button asChild size="sm" variant="outline">
              <Link href="/mi-dashboard#analisis">Ya está en Mi dashboard</Link>
            </Button>
          ) : (
            <PinAnalysisButton template={TEMPLATE} companyId={company.id} />
          )
        }
      />
      <Analysis pkg={run.data} canFix={canFix} explanation={explanation.ok ? explanation.data : null} />
    </>
  );
}

export default function Page({ searchParams }: PageProps<"/analisis-financiero/salud">) {
  return (
    <div className="grid gap-6">
      <Suspense fallback={<DashboardSkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
