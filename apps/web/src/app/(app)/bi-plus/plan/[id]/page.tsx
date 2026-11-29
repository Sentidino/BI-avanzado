import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ActionForm } from "@/components/bi-plus/action-form";
import { ActionStateForm } from "@/components/bi-plus/action-state-form";
import { DashboardError, DashboardSkeleton } from "@/components/dashboard/states";
import { getAction } from "@/lib/bi-plus";
import { ACTION_STATE_LABELS } from "@/lib/bi-plus-labels";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";
import { listUsers } from "@/lib/users";

export const metadata: Metadata = { title: "Acción de mejora" };

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const user = await getCurrentUser();
  const loaded = await attempt(getAction(user.tenantId, id));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={`/bi-plus/plan/${id}`} />;
  const action = loaded.data;
  const q = action.cuantificacion;
  const admin = hasRole(user.role, "cliente_admin");
  const editable = admin && ["propuesta", "aprobada", "en_curso"].includes(action.estado);
  const people = editable ? (await listUsers(user.tenantId)).filter((person) => person.active || person.id === action.responsable_id).map((person) => ({ id: person.id, nombre: person.name })) : [];
  return (
    <div className="grid gap-6">
      <header className="grid gap-2">
        <p className="text-[13px] text-muted-foreground">
          {ACTION_STATE_LABELS[action.estado]} · {action.responsable ?? "Sin responsable"} · {action.vence ? `vence el ${formatDate(action.vence)}` : "sin fecha"}
        </p>
        <h1 className="text-xl font-semibold tracking-tight">{action.titulo}</h1>
      </header>

      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-muted-foreground">Bruto del primer año ({q.meses_efecto_primer_anio} meses)</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(q.bruto_primer_anio)}</dd>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-muted-foreground">Coste del primer año</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(q.coste_primer_anio)}</dd>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-muted-foreground">Neto del primer año</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(q.neto_primer_anio)}</dd>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-muted-foreground">Neto anualizado</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(q.neto_anualizado)}</dd>
        </div>
      </dl>
      <p className="text-[13px] text-muted-foreground">
        El coste inicial es único y no resta del neto anualizado. Estas cifras son previstas
        {action.resultado_verificado !== null ? `; el resultado verificado el ${formatDate(action.fecha_verificacion ?? "")} fue ${formatEurosExact(action.resultado_verificado)}` : ""}.
        {action.grupo_solape ? ` Comparte base de ahorro con las acciones del grupo «${action.grupo_solape}»: la cartera cuenta solo la de mayor neto.` : ""}
      </p>

      {editable ? (
        <section aria-labelledby="editar" className="grid gap-3 rounded-xl border bg-card p-5">
          <h3 id="editar" className="text-sm font-semibold">
            Editar la acción
          </h3>
          <ActionForm action={action} people={people} />
        </section>
      ) : (
        <article className="grid gap-4 rounded-xl border bg-card p-5 text-sm">
          {(
            [
              ["Problema", action.problema],
              ["Hipótesis causal", action.hipotesis_causal],
              ["Qué se va a hacer", action.acciones],
              ["Métrica de validación", action.metrica_validacion],
              ["Límites de la cuantificación", action.limitaciones],
            ] as const
          ).map(([title, body]) => (
            <section key={title}>
              <h3 className="font-semibold">{title}</h3>
              <p className="mt-1 whitespace-pre-line text-muted-foreground">{body ?? "—"}</p>
            </section>
          ))}
        </article>
      )}
      {admin ? <ActionStateForm id={action.id} revision={action.revision} transitions={action.transiciones} /> : null}
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="grid gap-4">
      <Link href="/bi-plus/plan" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        ← Volver al plan de mejora
      </Link>
      <Suspense fallback={<DashboardSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}
