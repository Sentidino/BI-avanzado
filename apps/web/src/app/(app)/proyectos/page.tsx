import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { PortfolioContent } from "@/components/proyectos/portfolio-view";

export const metadata: Metadata = { title: "Proyectos" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Proyectos" lead="Rentabilidad, avance y alertas de cada proyecto, con las cifras de Odoo: lo ingresado, lo gastado por tipo, y cuáles se quedan por debajo del margen mínimo o fuera de plazo." />
      <Suspense fallback={<DashboardSkeleton />}>
        <PortfolioContent />
      </Suspense>
    </div>
  );
}
