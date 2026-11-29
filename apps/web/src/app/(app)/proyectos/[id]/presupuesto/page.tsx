import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { DataTable, cell } from "@/components/proyectos/parts";
import { attempt } from "@/lib/engine";
import { formatDateTime, formatDecimal, formatEurosExact } from "@/lib/format";
import { getProjectBudget, getProjectDetail } from "@/lib/projects";
import { requireRole } from "@/lib/session";
import { cn } from "@/lib/utils";

import { BudgetForm } from "./form";

export const metadata: Metadata = { title: "Presupuesto del proyecto" };

const money = (value: string | null) => (value === null ? "—" : formatEurosExact(value));

async function Budget({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireRole("cliente_admin");
  const key = (await params).id;
  const loaded = await attempt(Promise.all([getProjectDetail(user.tenantId, key), getProjectBudget(user.tenantId, key)]));
  if (!loaded.ok) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Presupuesto del proyecto" lead="El presupuesto teórico con el que se mide el sobrecoste y el margen previsto." />
        <DashboardError message={loaded.error} retryHref={`/proyectos/${key}/presupuesto`} />
      </div>
    );
  }
  const [detail, budget] = loaded.data;
  if (detail === null || budget === null) notFound();
  const own = budget.versiones[0];
  const initial = { ingresos: own?.ingresos ?? budget.derivado.ingresos ?? "", personal: own?.personal ?? budget.derivado.personal ?? "", compras: own?.compras ?? budget.derivado.compras ?? "", otros: own?.otros ?? "", horas: own?.horas ?? budget.derivado.horas ?? "" };
  const rows: [string, typeof budget.vigente][] = [
    ["Vigente", budget.vigente],
    ["Derivado de Odoo", budget.derivado],
  ];
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <PageHeader title={`Presupuesto: ${detail.proyecto.nombre}`} lead="El presupuesto teórico con el que se mide el sobrecoste, el valor ganado y el margen previsto. Cada guardado es una versión nueva: la anterior no se pierde." />
      <p className="text-sm">
        <Link href={`/proyectos/${key}`} className="text-primary underline-offset-4 hover:underline">
          Volver a la ficha del proyecto
        </Link>
      </p>
      <section aria-labelledby="comparar" className="grid gap-2">
        <h2 id="comparar" className="text-base font-semibold tracking-tight">
          Qué presupuesto se está usando
        </h2>
        <DataTable caption="Presupuesto vigente y el derivado de Odoo" columns={[{ label: "Presupuesto" }, { label: "Ingresos", right: true }, { label: "Personal", right: true }, { label: "Compras", right: true }, { label: "Otros", right: true }, { label: "Margen", right: true }]}>
          {rows.map(([label, plan]) => (
            <tr key={label} className="border-b last:border-b-0">
              <th scope="row" className={cn(cell, "text-left font-medium")}>
                {label}
                <span className="ml-2 text-[12px] font-normal text-muted-foreground">{label === "Vigente" ? (plan.fuente === "propio" ? "propio" : "el de Odoo") : plan.completo ? "completo" : `faltan: ${plan.faltan.join(", ")}`}</span>
              </th>
              <td className={cn(cell, "text-right")}>{money(plan.ingresos)}</td>
              <td className={cn(cell, "text-right")}>{money(plan.personal)}</td>
              <td className={cn(cell, "text-right")}>{money(plan.compras)}</td>
              <td className={cn(cell, "text-right")}>{money(plan.otros)}</td>
              <td className={cn(cell, "text-right")}>{money(plan.margen)}</td>
            </tr>
          ))}
        </DataTable>
        <p className="text-[13px] text-muted-foreground">Sin presupuesto propio se usa el derivado de Odoo (pedidos de venta, horas asignadas y pedidos de compra). Odoo no tiene de dónde sacar «otros gastos»: solo salen de un presupuesto propio.</p>
      </section>
      <section aria-labelledby="nueva" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="nueva" className="text-base font-semibold tracking-tight">
          Presupuesto propio
        </h2>
        <p className="mt-1 mb-4 max-w-[72ch] text-sm text-muted-foreground">Un campo vacío vale 0. El formulario parte de la última versión propia o, si no hay, de lo que deriva Odoo.</p>
        <BudgetForm projectKey={key} initial={initial} />
      </section>
      {budget.versiones.length > 0 ? (
        <section aria-labelledby="historial" className="grid gap-2">
          <h2 id="historial" className="text-base font-semibold tracking-tight">
            Historial de versiones
          </h2>
          <DataTable caption="Versiones del presupuesto propio, de más reciente a más antigua" columns={[{ label: "Versión" }, { label: "Fecha" }, { label: "Ingresos", right: true }, { label: "Personal", right: true }, { label: "Compras", right: true }, { label: "Otros", right: true }, { label: "Horas", right: true }, { label: "Motivo" }]}>
            {budget.versiones.map((version) => (
              <tr key={version.version} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, "text-left font-medium")}>
                  {version.version}
                </th>
                <td className={cell}>{formatDateTime(version.creado)}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(version.ingresos)}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(version.personal)}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(version.compras)}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(version.otros)}</td>
                <td className={cn(cell, "text-right")}>{version.horas === null ? "—" : `${formatDecimal(version.horas)} h`}</td>
                <td className={cell}>{version.motivo ?? "—"}</td>
              </tr>
            ))}
          </DataTable>
        </section>
      ) : null}
    </div>
  );
}

export default function Page({ params }: PageProps<"/proyectos/[id]/presupuesto">) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <Budget params={params} />
    </Suspense>
  );
}
