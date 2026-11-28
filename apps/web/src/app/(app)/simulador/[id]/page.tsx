import { ArrowLeft, FlaskConical, ListChecks, Lock, Scale, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, SectionTitle } from "@/components/dashboard/states";
import { ApprovePlanForm, DeletePlanForm, EditPlanForm } from "@/components/simulador/plan-forms";
import { SimulationBadge } from "@/components/simulador/simulation-badge";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { getSimBudget, getSimContent, getSimPlan } from "@/lib/simulador";
import { EVENT_LABELS, ORIGIN_LABELS, periodLabel, STATE_LABELS } from "@/lib/simulador-schema";

export const metadata: Metadata = { title: "Plan del simulador" };

async function Plan({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const user = await getCurrentUser();
  const loaded = await attempt(getSimPlan(user.tenantId, user.id, id));
  if (!loaded.ok) {
    if (loaded.error === "Ese plan no existe.") notFound();
    return <DashboardError message={loaded.error} retryHref={`/simulador/${id}`} />;
  }
  const plan = loaded.data;
  const canEdit = plan.es_mio && can(user.role, "simulador.editar");
  const editable = canEdit && plan.estado !== "presupuesto";
  const approved = plan.estado === "presupuesto";
  // Aprobar exige contenido del asistente y una empresa de Odoo: sin ellos no hay con qué comparar.
  const content = editable && plan.origen === "odoo" && plan.empresa ? await attempt(getSimContent(user.tenantId, user.id, id)) : null;
  const approvable = content?.ok === true && content.data.contenido !== null;
  const budget = approved ? await attempt(getSimBudget(user.tenantId, user.id, id)) : null;
  return (
    <div className="grid gap-8">
      <header className="grid gap-3">
        <Link href="/simulador" className="inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <ArrowLeft aria-hidden className="size-4" />
          Mis planes
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">{plan.nombre}</h1>
            <p className="mt-1.5 text-sm text-muted-foreground sm:text-base">{periodLabel(plan.anio, plan.mes_inicio, plan.horizonte)}</p>
          </div>
          <SimulationBadge />
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
          <div>
            <dt className="inline text-muted-foreground">Origen: </dt>
            <dd className="inline font-medium">
              {ORIGIN_LABELS[plan.origen]}
              {plan.empresa?.nombre ? ` · ${plan.empresa.nombre}` : ""}
            </dd>
          </div>
          <div>
            <dt className="inline text-muted-foreground">Estado: </dt>
            <dd className="inline font-medium">{STATE_LABELS[plan.estado]}</dd>
          </div>
          <div className="inline-flex items-center gap-1">
            {plan.compartido ? <Users aria-hidden className="size-3.5 text-muted-foreground" /> : <Lock aria-hidden className="size-3.5 text-muted-foreground" />}
            <dt className="sr-only">Quién lo ve: </dt>
            <dd className="font-medium">{plan.es_mio ? (plan.compartido ? "Compartido con el resto de usuarios del simulador" : "Solo lo ves tú") : `Plan de ${plan.propietario ?? "otra persona"}, compartido contigo (solo lectura)`}</dd>
          </div>
        </dl>
      </header>

      {plan.origen === "odoo" && plan.empresa ? (
        <section aria-labelledby="laboratorio" className="grid gap-3 rounded-2xl border bg-card p-5 sm:p-6">
          <SectionTitle id="laboratorio" title="Laboratorio de escenarios" lead="Prueba decisiones sobre tus datos reales: sube precios, pierde un cliente, contrata, compra una furgoneta… y mira al momento qué pasa con el resultado y con la caja." />
          <Link href={`/simulador/${plan.id}/laboratorio`} className="inline-flex h-10 w-fit items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50">
            <FlaskConical aria-hidden className="size-4" />
            Abrir el laboratorio
          </Link>
        </section>
      ) : null}

      <section aria-labelledby="asistente" className="grid gap-3 rounded-2xl border bg-card p-5 sm:p-6">
        <SectionTitle id="asistente" title="Asistente paso a paso" lead="Siete preguntas sencillas, cada una con su ayuda y un ejemplo, para poner tus ventas, costes, equipo y gastos. Si tienes datos en Odoo, empiezas con ellos ya puestos." />
        <Link href={`/simulador/${plan.id}/asistente`} className="inline-flex h-10 w-fit items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50">
          <ListChecks aria-hidden className="size-4" />
          {editable ? "Abrir el asistente" : "Ver el plan"}
        </Link>
      </section>

      {editable ? (
        <section aria-labelledby="datos-plan" className="grid gap-4 rounded-2xl border bg-card p-5 sm:p-6">
          <SectionTitle id="datos-plan" title="Datos del plan" />
          <EditPlanForm plan={plan} />
        </section>
      ) : null}

      {approved ? (
        <section aria-labelledby="presupuesto" className="grid gap-3 rounded-2xl border border-primary/40 bg-card p-5 sm:p-6">
          <SectionTitle id="presupuesto" title="Presupuesto aprobado" lead="Este plan está congelado: ya no se puede cambiar su contenido ni sus datos. Cada mes cerrado se compara con lo real de Odoo." />
          {budget?.ok && budget.data.aprobado ? (
            <p className="text-[13px] text-muted-foreground">
              Aprobado el {formatDateTime(budget.data.aprobado_en)}
              {budget.data.aprobado_por ? ` por ${budget.data.aprobado_por}` : ""}, con los datos de {budget.data.empresa.nombre ?? "la empresa"}.
            </p>
          ) : null}
          <Link href={`/simulador/${plan.id}/presupuesto`} className="inline-flex h-10 w-fit items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50">
            <Scale aria-hidden className="size-4" />
            Ver las desviaciones frente al real
          </Link>
        </section>
      ) : editable ? (
        <section aria-labelledby="aprobar" className="grid gap-3 rounded-2xl border bg-card p-5 sm:p-6">
          <SectionTitle id="aprobar" title="Aprobar como presupuesto" lead="Cuando el plan esté listo, apruébalo como el presupuesto del periodo: se congela una copia y cada mes cerrado se compara con lo real de Odoo, con las desviaciones explicadas en lenguaje llano." />
          {approvable ? (
            <ApprovePlanForm id={plan.id} name={plan.nombre} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {plan.origen !== "odoo" || !plan.empresa ? "Para aprobarlo como presupuesto el plan tiene que partir de una empresa de Odoo: sin ella no hay datos reales con los que compararlo." : "Rellena antes el plan con el asistente paso a paso: sin contenido no hay nada que congelar."}
            </p>
          )}
        </section>
      ) : null}

      <section aria-labelledby="historial" className="grid gap-3">
        <SectionTitle id="historial" title="Historial" lead="Quién ha hecho qué en este plan." />
        <ul className="grid gap-1.5 text-[13px]">
          {plan.historial.map((event, index) => (
            <li key={`${event.cuando}-${index}`} className="flex flex-wrap gap-x-2">
              <span className="font-medium">{EVENT_LABELS[event.accion] ?? event.accion}</span>
              <span className="text-muted-foreground">
                {formatDateTime(event.cuando)}
                {event.quien ? ` · ${event.quien}` : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {canEdit ? (
        <section aria-labelledby="borrar" className="grid gap-3 rounded-2xl border border-destructive/30 p-5 sm:p-6">
          <SectionTitle id="borrar" title="Borrar el plan" />
          <DeletePlanForm id={plan.id} name={plan.nombre} approved={approved} />
        </section>
      ) : null}
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Plan params={params} />
    </Suspense>
  );
}
