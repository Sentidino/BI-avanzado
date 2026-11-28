import { ArrowRight, Lock, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { NewPlanForm } from "@/components/simulador/plan-forms";
import { SimulationBadge } from "@/components/simulador/simulation-badge";
import { can } from "@/lib/capabilities";
import { getCompanies } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { getSimSettings, listSimPlans } from "@/lib/simulador";
import { ORIGIN_LABELS, periodLabel, STATE_LABELS, type SimPlan } from "@/lib/simulador-schema";

export const metadata: Metadata = { title: "Simulador de gestión" };

const STEPS = [
  { title: "Partimos de tus cifras", text: "Ventas, compras, personal y gastos del último año, tomados de Odoo y explicados en lenguaje llano." },
  { title: "Dices lo que esperas", text: "Lo que vas a vender, a quién vas a contratar, qué gastos nuevos tendrás. Dato a dato o en una tabla." },
  { title: "Pruebas decisiones", text: "Subir precios, perder un cliente, que suba un proveedor… y ves al momento qué pasa con el resultado y la caja." },
];

function PlanCard({ plan }: { plan: SimPlan }) {
  return (
    <li>
      <Link
        href={`/simulador/${plan.id}`}
        className="group grid gap-2 rounded-xl border bg-card p-4 outline-none transition-[border-color,box-shadow] hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50 sm:grid-cols-[1fr_auto] sm:items-center"
      >
        <span className="grid gap-1">
          <span className="text-[15px] font-semibold">{plan.nombre}</span>
          <span className="text-[13px] text-muted-foreground">{periodLabel(plan.anio, plan.mes_inicio, plan.horizonte)}</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
            <span>{ORIGIN_LABELS[plan.origen]}</span>
            {plan.empresa?.nombre ? <span>· {plan.empresa.nombre}</span> : null}
            <span>· {STATE_LABELS[plan.estado]}</span>
            <span className="inline-flex items-center gap-1">
              ·{" "}
              {plan.compartido ? <Users aria-hidden className="size-3.5" /> : <Lock aria-hidden className="size-3.5" />}
              {plan.es_mio ? (plan.compartido ? "Compartido" : "Solo tú") : `De ${plan.propietario ?? "otra persona"}`}
            </span>
            <span>· Actualizado el {formatDate(plan.actualizado.slice(0, 10))}</span>
          </span>
        </span>
        <span className="inline-flex items-center gap-1 text-sm font-medium text-primary">
          Abrir
          <ArrowRight aria-hidden className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
        </span>
      </Link>
    </li>
  );
}

async function Simulator() {
  const user = await getCurrentUser();
  const [plans, settings, companies] = await Promise.all([attempt(listSimPlans(user.tenantId, user.id)), attempt(getSimSettings(user.tenantId)), attempt(getCompanies(user.tenantId))]);
  if (!plans.ok) return <DashboardError message={plans.error} retryHref="/simulador" />;
  if (!settings.ok) return <DashboardError message={settings.error} retryHref="/simulador" />;
  const canEdit = can(user.role, "simulador.editar");
  const mine = plans.data.filter((plan) => plan.es_mio);
  const shared = plans.data.filter((plan) => !plan.es_mio);
  return (
    <div className="grid gap-10">
      {plans.data.length === 0 ? (
        <section aria-labelledby="como-funciona" className="grid gap-4">
          <SectionTitle id="como-funciona" title="Cómo funciona" lead="Tres pasos, sin necesidad de saber de finanzas. Te guiamos en cada uno." />
          <ol className="grid gap-3 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <li key={step.title} className="grid content-start gap-2 rounded-xl border bg-card p-4">
                <span className="grid size-7 place-items-center rounded-full bg-primary text-[13px] font-semibold text-primary-foreground tabular-nums">{index + 1}</span>
                <span className="text-sm font-semibold">{step.title}</span>
                <span className="text-[13px] text-muted-foreground">{step.text}</span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {canEdit ? (
        <section aria-labelledby="nuevo-plan" className="grid gap-4 rounded-2xl border bg-card p-5 sm:p-6">
          <SectionTitle id="nuevo-plan" title="Empieza un plan" lead="Un plan es tu previsión para un periodo. Luego podrás probar sobre él tantas decisiones como quieras sin perder la original." />
          <NewPlanForm
            companies={companies.ok ? companies.data : []}
            defaults={{ anio: settings.data.nuevo_plan.anio, mes_inicio: settings.data.nuevo_plan.mes_inicio, horizonte: settings.data.horizonte, compartido: settings.data.compartir_por_defecto }}
          />
        </section>
      ) : null}

      <section aria-labelledby="mis-planes" className="grid gap-3">
        <SectionTitle id="mis-planes" title="Mis planes" />
        {mine.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{canEdit ? "Todavía no has creado ningún plan." : "Tu usuario puede ver los planes que le compartan, pero no crear planes."}</p>
        ) : (
          <ul className="grid gap-2">
            {mine.map((plan) => (
              <PlanCard key={plan.id} plan={plan} />
            ))}
          </ul>
        )}
      </section>

      {shared.length ? (
        <section aria-labelledby="compartidos" className="grid gap-3">
          <SectionTitle id="compartidos" title="Compartidos conmigo" lead="Puedes verlos, pero solo su autor puede cambiarlos." />
          <ul className="grid gap-2">
            {shared.map((plan) => (
              <PlanCard key={plan.id} plan={plan} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Simulador de gestión"
        lead="Prueba decisiones sobre los datos reales de tu empresa antes de tomarlas: vender más, subir precios, contratar o que suba un proveedor. Nada de lo que hagas aquí cambia tus datos ni Odoo."
        actions={<SimulationBadge />}
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Simulator />
      </Suspense>
    </div>
  );
}
