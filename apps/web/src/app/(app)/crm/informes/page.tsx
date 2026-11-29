import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { reportAccess, type ReportId } from "@/lib/crm-reports";

import { REPORTS } from "./catalog";
import { Restricted } from "./restricted";

export const metadata: Metadata = { title: "Informes comerciales" };

const ORDER: ReportId[] = ["direccion", "cambios", "fiabilidad", "atencion", "prioridad", "seguimiento", "salud", "decision", "cierre", "ganadas", "velocidad", "captacion", "conversion", "contratacion", "referidos"];

async function List() {
  const allowed = (await Promise.all(ORDER.map(async (id) => ((await reportAccess(id)).ok ? id : null)))).filter((id): id is ReportId => id !== null);
  if (allowed.length === 0) return <Restricted message="Los informes comerciales son para la administración y para los comerciales con cartera. Un administrador puede vincular tu usuario a un comercial." />;
  return (
    <div className="grid gap-6">
      <ul className="grid gap-3 sm:grid-cols-2">
        {allowed.map((id) => (
          <li key={id}>
            <Link href={REPORTS[id].href} className="grid h-full gap-1 rounded-xl border bg-card p-4 outline-none hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50">
              <span className="font-semibold tracking-tight">{REPORTS[id].title}</span>
              <span className="text-sm text-muted-foreground">{REPORTS[id].lead}</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="max-w-[80ch] text-sm text-muted-foreground">
        Las tablas las calcula la app con los datos de Odoo y se ven siempre. La lectura de Claude se pide con un botón, se comprueba contra las tablas y se guarda como sugerencia.
      </p>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Informes comerciales" lead="Lo que hace falta para decidir, con las cifras del motor y, si lo pides, la lectura de Claude." />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <List />
      </Suspense>
    </div>
  );
}
