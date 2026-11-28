import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { CleanMissing } from "@/components/reports/clean-missing";
import { Personalize } from "@/components/reports/personalize";
import { ReportView } from "@/components/reports/view";
import { dashboardReport, effectiveLayout, MY_DASHBOARD, resolvePins } from "@/lib/dashboard-pins";
import { listPins } from "@/lib/dashboard-pins-store";
import { elementLabel, LAYOUT_VERSION } from "@/lib/reports/layout";
import { getLayout } from "@/lib/reports/layout-store";
import { getReport } from "@/lib/reports/store";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Mi dashboard" };

const PATH = "/mi-dashboard";

async function Body({ searchParams }: { searchParams: PageProps<"/mi-dashboard">["searchParams"] }) {
  const user = await getCurrentUser();
  // Los elementos son de informes de Finanzas: sin ese módulo la página no existe.
  if (!user.modules.includes("finanzas")) notFound();
  const params = await searchParams;
  const pins = await listPins(user.id);
  const slugs = [...new Set(pins.map((pin) => pin.slug))];
  const reports = new Map(await Promise.all(slugs.map(async (slug) => [slug, await getReport(user.tenantId, slug)] as const)));
  // Se resuelve con la configuración VIGENTE de cada informe y con el rol de hoy, no con lo que había al fijar.
  const { elements, missing } = resolvePins(pins, reports, (report) => hasRole(user.role, report.acceso));
  const keys = elements.map((element) => element.id);
  const saved = await getLayout(user.id, MY_DASHBOARD);
  const layout = effectiveLayout(saved, keys);
  const usable = saved?.version === LAYOUT_VERSION;
  // El orden del panel: el guardado y, al final, lo que se haya fijado después.
  const order = usable ? [...saved.orden.filter((id) => keys.includes(id)), ...keys.filter((id) => !saved.orden.includes(id))] : keys;

  return (
    <>
      <PageHeader
        title="Mi dashboard"
        lead="Los elementos de los informes que has fijado. Cambian con el informe de origen y con tus permisos de hoy; fijar no da acceso a nada nuevo."
        actions={
          elements.length > 1 ? (
            <Personalize slug={MY_DASHBOARD} path={PATH} blocks={elements.map((element) => ({ id: element.id, label: elementLabel(element) }))} initialOrder={order} initialHidden={usable ? saved.ocultos.filter((id) => keys.includes(id)) : []} personalized={usable} />
          ) : null
        }
      />
      {missing.length ? (
        <CleanMissing count={missing.length} />
      ) : null}
      {elements.length === 0 ? (
        <section aria-labelledby="vacio" className="grid gap-2 rounded-xl border border-dashed p-8 text-sm">
          <h2 id="vacio" className="text-base font-semibold">
            Todavía no has fijado nada
          </h2>
          <p className="max-w-[60ch] text-muted-foreground">
            En cualquier informe, pulsa <strong>Fijar</strong> sobre una tarjeta, una gráfica o una tabla y aparecerá aquí. Empieza por el{" "}
            <Link href="/resumen" className="font-medium text-foreground underline underline-offset-4">
              Resumen
            </Link>
            .
          </p>
        </section>
      ) : (
        <ReportView report={dashboardReport(elements)} path={PATH} tenantId={user.tenantId} userId={user.id} pins={new Set(keys)} searchParams={params} layout={layout} />
      )}
    </>
  );
}

export default function Page({ searchParams }: PageProps<"/mi-dashboard">) {
  return (
    <div className="grid gap-6">
      <Suspense fallback={<DashboardSkeleton />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
