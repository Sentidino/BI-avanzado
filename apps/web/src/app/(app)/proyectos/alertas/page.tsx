import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { AlertsContent } from "@/components/proyectos/alerts-view";

export const metadata: Metadata = { title: "Alertas de proyectos" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Alertas de proyectos" lead="Los proyectos que se pasan de los umbrales de margen, plazo o coste, de más a menos graves. Cada alerta dice el valor, el umbral y por qué salta." />
      <Suspense fallback={<DashboardSkeleton />}>
        <AlertsContent />
      </Suspense>
    </div>
  );
}
