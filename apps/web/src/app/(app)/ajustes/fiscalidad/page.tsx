import type { Metadata } from "next";
import { Suspense } from "react";

import { DashboardError } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getTaxProfiles } from "@/lib/bi-plus";
import { TERRITORY_LABELS } from "@/lib/bi-plus-labels";
import { attempt } from "@/lib/engine";
import { formatDate, formatDateTime } from "@/lib/format";
import { requireCapability } from "@/lib/session";

import { TaxProfileForm } from "./form";

export const metadata: Metadata = { title: "Fiscalidad" };

const yesNo = (value: boolean | null) => (value === null ? "sin indicar" : value ? "sí" : "no");

async function Settings() {
  const user = await requireCapability("fiscal.configurar");
  const loaded = await attempt(getTaxProfiles(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/ajustes/fiscalidad" />;
  const { empresas } = loaded.data;
  if (empresas.length === 0) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay empresas</AlertTitle>
        <AlertDescription>El perfil fiscal es de cada empresa de Odoo. Sincroniza primero para que aparezcan aquí.</AlertDescription>
      </Alert>
    );
  }
  return (
    <div className="grid gap-6">
      {empresas.map((company) => (
        <section key={company.id} aria-labelledby={`empresa-${company.id}`} className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6">
          <div>
            <h2 id={`empresa-${company.id}`} className="text-base font-semibold tracking-tight">
              {company.nombre}
            </h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              {company.vigente ? `Perfil vigente desde el ${formatDate(company.vigente.vigente_desde ?? "")}. Última modificación: ${company.vigente.actualizado ? formatDateTime(company.vigente.actualizado) : "sin fecha"}.` : "Sin perfil vigente: todo queda en revisión humana."}
            </p>
          </div>
          <TaxProfileForm empresa={company.id} nombre={company.nombre} perfil={company.vigente} />
          {company.historial.length > 1 || (company.historial.length === 1 && !company.vigente) ? (
            <div>
              <h3 className="text-[13px] font-semibold">Historial</h3>
              <ul className="mt-1.5 grid gap-1 text-[13px] text-muted-foreground">
                {company.historial.map((profile) => (
                  <li key={profile.vigente_desde}>
                    Desde el {formatDate(profile.vigente_desde ?? "")}: {profile.territorio ? TERRITORY_LABELS[profile.territorio] : "territorio sin indicar"}; criterio de caja {yesNo(profile.criterio_caja)}, SII {yesNo(profile.sii)}, prorrata{" "}
                    {yesNo(profile.prorrata)}.
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Fiscalidad</h1>
        <p className="mt-2 max-w-[70ch] text-muted-foreground">
          El territorio y el régimen fiscal de cada empresa, con su fecha de inicio. Decide qué reglas pueden aplicarse en Sentidiño BI+: nada se supone, y sin estos datos todo queda en revisión humana. Es control preventivo, no asesoramiento
          ni presentación de declaraciones.
        </p>
      </header>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <Settings />
      </Suspense>
    </div>
  );
}
