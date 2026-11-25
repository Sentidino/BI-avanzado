import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { query } from "@/lib/db";
import { requireRole } from "@/lib/session";

import { ResponseForm } from "./form";

export const metadata: Metadata = { title: "Atención de consultas" };

async function Config() {
  const user = await requireRole("cliente_admin");
  const rows = await query<{ hora_inicio: number; hora_fin: number; objetivo_min: number; objetivos: Record<string, number> }>(
    `SELECT hora_inicio, hora_fin, objetivo_min, objetivos FROM crm_response_config WHERE tenant_id = $1`,
    [user.tenantId],
  );
  const row = rows[0];
  return (
    <ResponseForm
      initial={{
        hora_inicio: String(row?.hora_inicio ?? 9),
        hora_fin: String(row?.hora_fin ?? 18),
        objetivo_min: String(row?.objetivo_min ?? 240),
        objetivos: Object.entries(row?.objetivos ?? {})
          .map(([channel, minutes]) => `${channel}: ${minutes}`)
          .join("\n"),
      }}
    />
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Atención de consultas"
        lead="Vuestro horario laborable y en cuánto tiempo queréis dar la primera atención a una consulta. Lo usa el informe «Reparto de consultas y primera atención». No se tienen en cuenta los festivos."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Config />
      </Suspense>
    </div>
  );
}
