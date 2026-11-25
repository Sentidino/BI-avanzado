import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getPlan } from "@/lib/bi-plus";
import { ACTION_STATE_LABELS, LEVEL_LABELS } from "@/lib/bi-plus-labels";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Plan de mejora" };

async function Plan() {
  const user = await getCurrentUser();
  const loaded = await attempt(getPlan(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/plan" />;
  const { acciones, cartera } = loaded.data;
  const canEdit = hasRole(user.role, "cliente_admin");
  const { previsto, realizado } = cartera;
  return (
    <div className="grid min-w-0 gap-8 [&>*]:min-w-0">
      {canEdit ? (
        <div>
          <Button asChild size="sm">
            <Link href="/bi-plus/plan/nueva">Nueva acción</Link>
          </Button>
        </div>
      ) : null}

      <section aria-label="Cartera de medidas" className="grid gap-3">
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border bg-card p-4">
            <dt className="text-muted-foreground">Previsto: beneficio neto del primer año</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(previsto.neto_primer_anio)}</dd>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <dt className="text-muted-foreground">Previsto: beneficio neto anualizado</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(previsto.neto_anualizado)}</dd>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <dt className="text-muted-foreground">Previsto: coste inicial</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(previsto.coste_inicial)}</dd>
          </div>
          <div className="rounded-xl border bg-card p-4">
            <dt className="text-muted-foreground">Realizado (verificado)</dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(realizado.resultado_verificado)}</dd>
          </div>
        </dl>
        <p className="text-[13px] text-muted-foreground">
          {previsto.sumadas} de {previsto.acciones} acciones previstas suman en la cartera; {realizado.acciones} verificadas. {cartera.politica}
        </p>
        {[...previsto.no_sumadas_por_solape, ...realizado.no_sumadas_por_solape].length > 0 ? (
          <Alert>
            <AlertTitle>Acciones que no se suman por compartir base de ahorro</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-5">
                {[...previsto.no_sumadas_por_solape, ...realizado.no_sumadas_por_solape].map((item) => (
                  <li key={item.id}>
                    <Link href={`/bi-plus/plan/${item.id}`} className="underline underline-offset-4">
                      {item.titulo}
                    </Link>{" "}
                    (grupo «{item.grupo}»)
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        ) : null}
      </section>

      {acciones.length === 0 ? (
        <Alert>
          <AlertTitle>Todavía no hay acciones</AlertTitle>
          <AlertDescription>Una acción convierte un hallazgo o un diagnóstico en una decisión con responsable, plazo, coste y beneficio medibles.</AlertDescription>
        </Alert>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[900px] text-sm">
            <caption className="sr-only">Acciones del plan de mejora</caption>
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-4 py-2 font-medium">Acción</th>
                <th scope="col" className="px-4 py-2 font-medium">Estado</th>
                <th scope="col" className="px-4 py-2 font-medium">Prioridad</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Neto primer año</th>
                <th scope="col" className="px-4 py-2 font-medium">Responsable</th>
                <th scope="col" className="px-4 py-2 font-medium">Vence</th>
              </tr>
            </thead>
            <tbody>
              {acciones.map((action) => (
                <tr key={action.id} className="border-b last:border-0">
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    <Link href={`/bi-plus/plan/${action.id}`} className="underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                      {action.titulo}
                    </Link>
                    {action.grupo_solape ? <span className="block text-xs font-normal text-muted-foreground">Grupo de solape: {action.grupo_solape}</span> : null}
                  </th>
                  <td className="px-4 py-3">{ACTION_STATE_LABELS[action.estado]}</td>
                  <td className="px-4 py-3">{LEVEL_LABELS[action.prioridad]}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatEurosExact(action.cuantificacion.neto_primer_anio)}</td>
                  <td className="px-4 py-3">{action.responsable ?? "Sin asignar"}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{action.vence ? formatDate(action.vence) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Plan de mejora"
        lead="Las acciones que salen de los hallazgos y del diagnóstico, con responsable, plazo, coste y beneficio. La cartera no suma las que comparten base de ahorro y separa lo previsto de lo verificado."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Plan />
      </Suspense>
    </div>
  );
}
