import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton } from "@/components/dashboard/states";
import { Laboratorio } from "@/components/simulador/laboratorio";
import { assistantConfigured } from "@/lib/assistant/run";
import { attempt } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";
import { getSimContent, getSimLab, getSimPlan, listSimScenarios, simHelpEnabled } from "@/lib/simulador";

export const metadata: Metadata = { title: "Laboratorio del simulador" };

async function Lab({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const user = await getCurrentUser();
  const plan = await attempt(getSimPlan(user.tenantId, user.id, id));
  if (!plan.ok) {
    if (plan.error === "Ese plan no existe.") notFound();
    return <DashboardError message={plan.error} retryHref={`/simulador/${id}/laboratorio`} />;
  }
  // Si el plan tiene contenido del asistente, el laboratorio parte de él y no de lo real de Odoo.
  const content = await attempt(getSimContent(user.tenantId, user.id, id));
  const saved = content.ok && content.data.contenido !== null;
  // «Pregúntame» solo si el cliente tiene la ayuda activada y hay clave de Claude.
  const help = assistantConfigured() && (await attempt(simHelpEnabled(user.tenantId)).then((result) => result.ok && result.data));
  const [lab, scenarios] = await Promise.all([
    attempt(getSimLab(user.tenantId, user.id, id, {}, saved)),
    // Los escenarios guardados solo existen sobre un plan con contenido del asistente.
    saved ? attempt(listSimScenarios(user.tenantId, user.id, id)) : Promise.resolve(null),
  ]);
  return (
    <div className="grid gap-6">
      <header className="grid gap-3">
        <Link href={`/simulador/${id}`} className="inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <ArrowLeft aria-hidden className="size-4" />
          {plan.data.nombre}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">Laboratorio de escenarios</h1>
      </header>
      {lab.ok ? <Laboratorio planId={id} planName={plan.data.nombre} initial={lab.data} saved={saved} help={help} scenarios={{ list: scenarios?.ok ? scenarios.data : null, error: scenarios && !scenarios.ok ? scenarios.error : null }} /> : <DashboardError message={lab.error} retryHref={`/simulador/${id}/laboratorio`} />}
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Lab params={params} />
    </Suspense>
  );
}
