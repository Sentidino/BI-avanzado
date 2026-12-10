import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { ANALYSES } from "@/lib/af2-package";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Análisis financiero II" };

async function Body() {
  const user = await getCurrentUser();
  // «Análisis financiero II» es parte de Finanzas: sin ese módulo la página no existe.
  if (!user.modules.includes("finanzas")) notFound();
  return (
    <>
      <PageHeader title="Análisis financiero II" lead="Preguntas de dirección financiera con su cálculo, sus fuentes y lo que falta. Las cifras las calcula el motor sobre los datos de Odoo; ninguna la escribe la IA." />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.values(ANALYSES).map((analysis) => (
          <li key={analysis.href}>
            <Link href={analysis.href} className="press grid h-full gap-1 rounded-xl border bg-card p-5 outline-none hover:border-foreground/30 focus-visible:ring-3 focus-visible:ring-ring/50">
              <span className="text-base font-semibold tracking-tight">{analysis.titulo}</span>
              <span className="text-sm text-muted-foreground">{analysis.pregunta}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <Suspense fallback={<DashboardSkeleton />}>
        <Body />
      </Suspense>
    </div>
  );
}
