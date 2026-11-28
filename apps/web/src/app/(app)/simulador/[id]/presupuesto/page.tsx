import { ArrowLeft, Lock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton } from "@/components/dashboard/states";
import { BudgetView } from "@/components/simulador/budget-view";
import { SimulationBadge } from "@/components/simulador/simulation-badge";
import { attempt } from "@/lib/engine";
import { formatDateTime, formatMonthYearShort } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";
import { getSimBudget, getSimPlan, getSimVariances } from "@/lib/simulador";
import { cutOptions } from "@/lib/simulador-budget";
import { periodLabel } from "@/lib/simulador-schema";

export const metadata: Metadata = { title: "Presupuesto del simulador" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ corte?: string }> };

const CUT = /^\d{4}-\d{2}-\d{2}$/;

async function Budget({ params, searchParams }: Props) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const { corte } = await searchParams;
  const user = await getCurrentUser();
  const plan = await attempt(getSimPlan(user.tenantId, user.id, id));
  if (!plan.ok) {
    if (plan.error === "Ese plan no existe.") notFound();
    return <DashboardError message={plan.error} retryHref={`/simulador/${id}/presupuesto`} />;
  }
  const budget = await attempt(getSimBudget(user.tenantId, user.id, id));
  if (!budget.ok) return <DashboardError message={budget.error} retryHref={`/simulador/${id}/presupuesto`} />;
  const header = (
    <header className="grid gap-3">
      <Link href={`/simulador/${id}`} className="inline-flex w-fit items-center gap-1 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
        <ArrowLeft aria-hidden className="size-4" />
        {plan.data.nombre}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] sm:text-3xl">Presupuesto y desviaciones</h1>
        <SimulationBadge />
      </div>
    </header>
  );
  if (!budget.data.aprobado) {
    return (
      <div className="grid gap-6">
        {header}
        <p role="status" className="rounded-xl border bg-card p-5 text-sm">
          Este plan todavía no es un presupuesto. Cuando esté listo, apruébalo desde su página para congelarlo y poder compararlo con lo real.{" "}
          <Link href={`/simulador/${id}`} className="font-medium underline underline-offset-2">
            Ir al plan
          </Link>
        </p>
      </div>
    );
  }
  const today = todayInMadrid();
  const options = cutOptions(budget.data.meses, today);
  const cut = corte && CUT.test(corte) && options.some((o) => o.cut === corte) ? corte : undefined;
  const variances = await attempt(getSimVariances(user.tenantId, user.id, id, cut));
  const period = periodLabel(budget.data.periodo.anio, budget.data.periodo.mes_inicio, budget.data.periodo.horizonte);
  return (
    <div className="grid gap-6">
      {header}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <Lock aria-hidden className="size-3.5" />
          Congelado el {formatDateTime(budget.data.aprobado_en)}
          {budget.data.aprobado_por ? ` por ${budget.data.aprobado_por}` : ""}
        </span>
        <span>{period}</span>
        <span>{budget.data.empresa.nombre ?? "Empresa de Odoo"}</span>
      </p>
      {options.length > 1 ? (
        <form method="get" className="flex flex-wrap items-end gap-2 print:hidden">
          <label className="grid gap-1 text-[13px] font-medium">
            Comparar hasta el cierre de
            <select name="corte" defaultValue={(variances.ok && options.find((o) => o.cut === variances.data.corte)?.cut) || options.at(-1)?.cut} className="h-10 min-w-48 rounded-md border border-input bg-card px-3 text-sm">
              {options.map((o) => (
                <option key={o.cut} value={o.cut}>
                  {formatMonthYearShort(o.month)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="h-10 rounded-md border bg-card px-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
            Ver
          </button>
        </form>
      ) : null}
      {variances.ok ? <BudgetView planName={plan.data.nombre} period={period} variances={variances.data} /> : <DashboardError message={variances.error} retryHref={`/simulador/${id}/presupuesto`} />}
    </div>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Budget {...props} />
    </Suspense>
  );
}
