import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton } from "@/components/dashboard/states";
import { Asistente } from "@/components/simulador/asistente";
import { AskHelp, WIZARD_QUESTIONS } from "@/components/simulador/ask-help";
import { assistantConfigured } from "@/lib/assistant/run";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";
import { getSimContent, getSimPlan, getSimReference, simHelpEnabled } from "@/lib/simulador";
import { periodLabel } from "@/lib/simulador-schema";

export const metadata: Metadata = { title: "Asistente del simulador" };

async function Wizard({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ paso?: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const step = Number((await searchParams).paso);
  const user = await getCurrentUser();
  const plan = await attempt(getSimPlan(user.tenantId, user.id, id));
  if (!plan.ok) {
    if (plan.error === "Ese plan no existe.") notFound();
    return <DashboardError message={plan.error} retryHref={`/simulador/${id}/asistente`} />;
  }
  const content = await attempt(getSimContent(user.tenantId, user.id, id));
  if (!content.ok) return <DashboardError message={content.error} retryHref={`/simulador/${id}/asistente`} />;
  // Lo real de los últimos 12 meses sirve para «no lo sé», «volver al dato real» y los avisos; si falla, el asistente funciona igual.
  const fromOdoo = plan.data.origen === "odoo" && plan.data.empresa !== null;
  const reference = fromOdoo ? await attempt(getSimReference(user.tenantId, user.id, id)) : null;
  const editable = plan.data.es_mio && can(user.role, "simulador.editar") && plan.data.estado !== "presupuesto";
  const help = assistantConfigured() && (await attempt(simHelpEnabled(user.tenantId)).then((result) => result.ok && result.data));
  const period = { anio: plan.data.anio, mes_inicio: plan.data.mes_inicio, horizonte: plan.data.horizonte };
  return (
    <div className="grid gap-6">
      <header className="grid gap-3">
        <Link href={`/simulador/${id}`} className="inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <ArrowLeft aria-hidden className="size-4" />
          {plan.data.nombre}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">Asistente del plan</h1>
      </header>
      <Asistente
        planId={id}
        planName={plan.data.nombre}
        period={period}
        periodText={periodLabel(plan.data.anio, plan.data.mes_inicio, plan.data.horizonte)}
        companyName={plan.data.empresa?.nombre ?? null}
        fromOdoo={fromOdoo}
        initial={content.data}
        reference={reference?.ok ? reference.data : null}
        canEdit={editable}
        initialStep={Number.isInteger(step) && step >= 1 && step <= 8 ? step : content.data.contenido ? 2 : 1}
      />
      {help ? <AskHelp questions={WIZARD_QUESTIONS} /> : null}
    </div>
  );
}

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ paso?: string }> }) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Wizard params={params} searchParams={searchParams} />
    </Suspense>
  );
}
