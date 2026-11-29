import type { Metadata } from "next";
import { Suspense } from "react";

import { RankingContent } from "@/components/clientes/ranking-view";
import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";

export const metadata: Metadata = { title: "Ranking de clientes" };

export default function Page({ searchParams }: PageProps<"/clientes/ranking/facturacion">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Ranking de clientes" lead="Tus clientes de mejor a peor, por lo que te dejan de margen o por lo que facturan. Las suscripciones van aparte, además de sumar en los totales." />
      <Suspense fallback={<DashboardSkeleton />}>
        <RankingContent view="facturacion" search={searchParams} />
      </Suspense>
    </div>
  );
}
