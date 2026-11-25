import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/session";

import { FitForm } from "./form";

export const metadata: Metadata = { title: "Encaje de las cuentas" };

async function Config() {
  const user = await requireRole("cliente_admin");
  const rows = await query<{ sectores: string[]; zonas: string[]; plantilla_min: number | null; plantilla_max: number | null; interes_dias: number }>(
    `SELECT sectores, zonas, plantilla_min, plantilla_max, interes_dias FROM crm_fit_config WHERE tenant_id = $1`,
    [user.tenantId],
  );
  const row = rows[0];
  return (
    <FitForm
      initial={{
        sectores: (row?.sectores ?? []).join(", "),
        zonas: (row?.zonas ?? []).join(", "),
        plantilla_min: row?.plantilla_min?.toString() ?? "",
        plantilla_max: row?.plantilla_max?.toString() ?? "",
        interes_dias: String(row?.interes_dias ?? 30),
      }}
    />
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Encaje de las cuentas"
        lead="Qué es para vosotros una cuenta de encaje alto. Lo usa el informe «A qué leads dedicar tiempo esta semana». Una cuenta tiene encaje alto si cumple todos los criterios que rellenes; sin criterios, el encaje sale como desconocido."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Config />
      </Suspense>
    </div>
  );
}
