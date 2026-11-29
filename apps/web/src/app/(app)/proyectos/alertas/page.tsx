import type { Metadata } from "next";
import { Suspense } from "react";

import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { AlertsContent } from "@/components/proyectos/alerts-view";

export const metadata: Metadata = { title: "Alertas de proyectos" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Alertas de proyectos" lead="Los proyectos que se pasan de los umbrales de margen, plazo o coste, de más a menos graves. Cada alerta dice el valor, el umbral y por qué salta." />
      <Suspense fallback={null}>
        <AllCompaniesNotice what="La cartera de proyectos" detail="Un proyecto une a todas las empresas que usan su cuenta analítica (el pedido puede estar en una y las facturas en otra); el reparto por empresa está en la ficha de cada proyecto." />
      </Suspense>
      <Suspense fallback={<DashboardSkeleton />}>
        <AlertsContent />
      </Suspense>
    </div>
  );
}
