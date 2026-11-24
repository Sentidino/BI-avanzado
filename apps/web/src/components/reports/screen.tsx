import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit";
import { getReport } from "@/lib/reports/store";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

import { AlertsBanner } from "./alerts-banner";
import { ReportView } from "./view";

type Raw = Record<string, string | string[] | undefined>;

async function Body({ slug, path, searchParams }: { slug: string; path: string; searchParams: Promise<Raw> }) {
  const user = await getCurrentUser();
  const report = await getReport(user.tenantId, slug);
  // Un informe restringido no existe para quien no llega a ese rol.
  if (!report || !hasRole(user.role, report.acceso)) notFound();
  const params = await searchParams;
  await noteReportView(user, slug, params);
  return (
    <>
      <PageHeader title={report.titulo} lead={report.descripcion} />
      {slug === "resumen" ? (
        <Suspense fallback={null}>
          <AlertsBanner tenantId={user.tenantId} role={user.role} />
        </Suspense>
      ) : null}
      <ReportView report={report} path={path} tenantId={user.tenantId} searchParams={params} />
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
