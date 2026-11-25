import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardError } from "@/components/dashboard/states";
import { getAuditSettings } from "@/lib/bi-plus";
import { attempt } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { requireRole } from "@/lib/session";
import { formatAmountInput } from "@/lib/targets-format";

import { AuditSettingsForm } from "./form";

export const metadata: Metadata = { title: "Auditoría contable" };

async function Settings() {
  const user = await requireRole("cliente_admin");
  const loaded = await attempt(getAuditSettings(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/ajustes/auditoria-contable" />;
  const { materialidad, marco, actualizado } = loaded.data;
  return (
    <div className="grid gap-4">
      <AuditSettingsForm materialidad={Number(materialidad) === 0 ? "" : formatAmountInput(materialidad)} marco={marco} />
      <p className="text-[13px] text-muted-foreground">{actualizado ? `Última modificación: ${formatDateTime(actualizado)}.` : "Todavía no se han guardado: valen los valores por defecto."}</p>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Auditoría contable</h1>
        <p className="mt-2 max-w-[70ch] text-muted-foreground">
          Los criterios de este cliente para los controles de Sentidiño BI+: qué importe se considera material y con qué marco contable se revisa. Cada cambio queda en el registro de accesos.
        </p>
      </header>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <Settings />
      </Suspense>
    </div>
  );
}
