import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { pinKey } from "@/lib/dashboard-pins";
import { listPins } from "@/lib/dashboard-pins-store";
import { applyLayout, defaultOrder, elementLabel, LAYOUT_VERSION } from "@/lib/reports/layout";
import { getLayout } from "@/lib/reports/layout-store";
import { getReport } from "@/lib/reports/store";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

import { AlertsBanner } from "./alerts-banner";
import { Personalize } from "./personalize";
import { ReportView } from "./view";

type Raw = Record<string, string | string[] | undefined>;

async function Body({ slug, path, searchParams }: { slug: string; path: string; searchParams: Promise<Raw> }) {
  const user = await getCurrentUser();
  const report = await getReport(user.tenantId, slug);
  // Un informe restringido no existe para quien no llega a ese rol.
  if (!report || !hasRole(user.role, report.acceso)) notFound();
  const params = await searchParams;
  await noteReportView(user, slug, params);
  const layout = await getLayout(user.id, slug);
  // Con Finanzas se puede fijar cualquier elemento del informe en «Mi dashboard».
  const pins = user.modules.includes("finanzas") ? new Set((await listPins(user.id)).map((pin) => pinKey(pin.slug, pin.id))) : undefined;
  const { personalized } = applyLayout(report.elementos, layout);
  const usable = personalized && layout?.version === LAYOUT_VERSION;
  const allIds = defaultOrder(report.elementos).map((element) => element.id);
  // El orden del panel: el guardado y, al final, lo que se haya añadido al informe después.
  const order = usable ? [...layout.orden.filter((id) => allIds.includes(id)), ...allIds.filter((id) => !layout.orden.includes(id))] : allIds;
  return (
    <>
      <PageHeader
        title={report.titulo}
        lead={report.descripcion}
        actions={
          report.elementos.length > 1 ? (
            <Personalize
              slug={slug}
              path={path}
              blocks={report.elementos.map((element) => ({ id: element.id, label: elementLabel(element) }))}
              initialOrder={order}
              initialHidden={usable ? layout.ocultos.filter((id) => allIds.includes(id)) : []}
              personalized={usable}
            />
          ) : null
        }
      />
      {slug === "resumen" ? (
        <Suspense fallback={null}>
          <AlertsBanner tenantId={user.tenantId} role={user.role} />
        </Suspense>
      ) : null}
      <ReportView report={report} path={path} tenantId={user.tenantId} userId={user.id} pins={pins} searchParams={params} layout={layout} />
    </>
  );
}

/** Página de un informe: lee su configuración y la pinta. Sirve igual para los de partida y los propios. */
export function ReportScreen({ slug, path, searchParams }: { slug: string | Promise<string>; path?: string; searchParams: Promise<Raw> }) {
  return (
    <div className="grid gap-6">
      <Suspense fallback={<DashboardSkeleton />}>
        <Resolved slug={slug} path={path} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Resolved({ slug, path, searchParams }: { slug: string | Promise<string>; path?: string; searchParams: Promise<Raw> }) {
  const resolved = await slug;
  return <Body slug={resolved} path={path ?? `/informes/${resolved}`} searchParams={searchParams} />;
}
