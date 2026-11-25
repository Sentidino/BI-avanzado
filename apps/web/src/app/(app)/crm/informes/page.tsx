import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { canSeeDirectionReports } from "@/lib/crm-reports";

import { Restricted } from "./restricted";

export const metadata: Metadata = { title: "Informes comerciales" };

const READY = [
  { href: "/crm/informes/direccion", title: "Dirección comercial", lead: "¿Quién tiene cobertura suficiente y qué decisión necesita dirección esta semana? Previsión por comercial, equipo y total en el mes, el trimestre, 90 y 180 días." },
  { href: "/crm/informes/cambios", title: "Qué ha cambiado en la previsión", lead: "Entre dos cortes semanales: altas, aplazamientos, ganadas, perdidas y cambios de importe y de probabilidad, cada oportunidad una sola vez." },
];

async function List() {
  if (!(await canSeeDirectionReports())) return <Restricted />;
  return (
    <div className="grid gap-6">
      <ul className="grid gap-3 sm:grid-cols-2">
        {READY.map((report) => (
          <li key={report.href}>
            <Link href={report.href} className="grid h-full gap-1 rounded-xl border bg-card p-4 outline-none hover:border-primary/50 focus-visible:ring-3 focus-visible:ring-ring/50">
              <span className="font-semibold tracking-tight">{report.title}</span>
              <span className="text-sm text-muted-foreground">{report.lead}</span>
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
      <PageHeader title="Informes comerciales" lead="Lo que necesita dirección para decidir, con las cifras del motor y, si lo pides, la lectura de Claude." />
      <Suspense fallback={<DashboardSkeleton />}>
        <List />
      </Suspense>
    </div>
  );
}
