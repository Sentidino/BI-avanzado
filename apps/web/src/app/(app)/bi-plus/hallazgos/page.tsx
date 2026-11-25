import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { attempt } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";

export const metadata: Metadata = { title: "Hallazgos" };

async function Findings() {
  const allowed = await attempt(requireModuleData("bi_plus"));
  if (!allowed.ok) return <DashboardError message={allowed.error} retryHref="/bi-plus/hallazgos" />;
  return (
    <Alert>
      <AlertTitle>Todavía no hay hallazgos</AlertTitle>
      <AlertDescription>
        <p>
          Aparecerán aquí cuando se ejecuten los controles: cada uno con su regla, evidencia, importe observado, severidad, confianza, responsable y
          seguimiento hasta el cierre verificado.
        </p>
        <p className="mt-2">
          <Link href="/bi-plus" className="font-medium text-foreground underline underline-offset-4">
            Ver el catálogo de controles
          </Link>
        </p>
      </AlertDescription>
    </Alert>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Hallazgos"
        lead="Lo que han encontrado los controles, separado en errores confirmados, anomalías pendientes de revisión y oportunidades de mejora."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Findings />
      </Suspense>
    </div>
  );
}
