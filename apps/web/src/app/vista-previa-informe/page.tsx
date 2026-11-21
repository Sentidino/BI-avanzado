import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { ReportView } from "@/components/reports/view";
import { getDraftConfig } from "@/lib/reports/store";
import { requireRole } from "@/lib/session";

export const metadata: Metadata = { title: "Vista previa del informe" };
const PATH = "/vista-previa-informe";

type Raw = Record<string, string | string[] | undefined>;

async function Preview({ searchParams }: { searchParams: Promise<Raw> }) {
  const user = await requireRole("cliente_admin");
  const report = await getDraftConfig(user.tenantId, user.id);
  if (!report) return <p className="text-sm text-muted-foreground">No hay ningún borrador que previsualizar.</p>;
  return (
    <>
      <PageHeader title={report.titulo} lead={report.descripcion} />
      <ReportView report={report} path={PATH} tenantId={user.tenantId} searchParams={await searchParams} />
    </>
  );
}

/** Borrador del editor pintado con datos reales. Se muestra dentro del editor, en un marco. */
export default function Page({ searchParams }: PageProps<"/vista-previa-informe">) {
  return (
    <main className="mx-auto grid w-full max-w-7xl gap-6 px-4 py-6">
      <Suspense fallback={<DashboardSkeleton />}>
        <Preview searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
