import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardError } from "@/components/dashboard/states";
import { getTaxSettings } from "@/lib/bi-plus";
import { attempt } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { requireCapability } from "@/lib/session";

import { TaxSettingsForm } from "./form";

export const metadata: Metadata = { title: "Fiscalidad" };

async function Settings() {
  const user = await requireCapability("fiscal.configurar");
  const loaded = await attempt(getTaxSettings(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/ajustes/fiscalidad" />;
  const { territorio, criterio_caja, sii, prorrata, actualizado } = loaded.data;
  return (
    <div className="grid gap-4">
      <TaxSettingsForm territorio={territorio} criterioCaja={criterio_caja} sii={sii} prorrata={prorrata} />
      <p className="text-[13px] text-muted-foreground">{actualizado ? `Última modificación: ${formatDateTime(actualizado)}.` : "Todavía no se han indicado: todo queda en revisión humana."}</p>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Fiscalidad</h1>
        <p className="mt-2 max-w-[70ch] text-muted-foreground">
          El territorio y el régimen fiscal de este cliente. Decide qué reglas pueden aplicarse en Sentidiño BI+: nada se supone, y sin estos datos todo queda en revisión humana. Es control preventivo, no asesoramiento
          ni presentación de declaraciones.
        </p>
      </header>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <Settings />
      </Suspense>
    </div>
  );
}
