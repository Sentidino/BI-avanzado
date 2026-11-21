import type { Metadata } from "next";
import { Suspense } from "react";

import { listCustomMetrics } from "@/lib/custom-metrics";
import { attempt, engineFetch } from "@/lib/engine";
import { getAccountMapping } from "@/lib/metrics";
import { getCatalog } from "@/lib/reports/catalog";
import { requireRole } from "@/lib/session";

import { DeleteMetric, MetricForm, type NumericOption } from "./forms";

export const metadata: Metadata = { title: "Métricas a medida" };

async function journals(tenantId: string): Promise<NumericOption[]> {
  const loaded = await attempt(
    engineFetch("/reports/dimension-values", { method: "POST", tenantId, body: { dimension: "diario", busqueda: "", limite: 50 } }),
  );
  if (!loaded.ok) return [];
  const values = (loaded.data as { valores?: { id: unknown; nombre: unknown }[] }).valores ?? [];
  return values.flatMap((value) => (typeof value.id === "number" && typeof value.nombre === "string" ? [{ id: value.id, nombre: value.nombre }] : []));
}

async function Metrics() {
  const user = await requireRole("sentidino_admin");
  const [custom, catalog, mapping, journalList] = await Promise.all([
    listCustomMetrics(user.tenantId),
    getCatalog(user.tenantId),
    getAccountMapping(user.tenantId),
    journals(user.tenantId),
  ]);
  const names = new Map(catalog.metricas.map((metric) => [metric.id, metric.nombre]));
  const metrics = [...catalog.metricas].sort((a, b) => a.nombre.localeCompare(b.nombre, "es")).map((metric) => ({ id: metric.id, nombre: metric.nombre }));
  const accounts = mapping.cuentas.map((account) => ({ id: account.id, nombre: `${account.codigo ?? ""} ${account.nombre ?? ""}`.trim() }));
  return (
    <>
      <section aria-labelledby="nueva" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="nueva" className="text-base font-semibold tracking-tight">Nueva métrica</h2>
        <p className="mt-1 mb-4 max-w-[72ch] text-sm text-muted-foreground">
          Se comprueba antes de guardar: que la fórmula solo use operaciones permitidas, que las métricas existan y que no
          dependa de sí misma. No admite SQL ni datos que no estén ya en el catálogo.
        </p>
        <MetricForm metrics={metrics} accounts={accounts} journals={journalList} />
      </section>
      <section aria-labelledby="propias" className="grid gap-3">
        <h2 id="propias" className="text-xl font-semibold tracking-tight">Métricas a medida de este cliente</h2>
        {custom.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Todavía no hay ninguna.</p>
        ) : (
          <ul className="grid gap-3">
            {custom.map((metric) => (
              <li key={metric.id} className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-card p-5">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold tracking-tight">{metric.nombre}</h3>
                  <p className="tabular mt-0.5 text-[13px] text-muted-foreground">{metric.id}</p>
                  <p className="mt-2 text-sm">
                    {metric.calculo.tipo === "formula" ? (
                      <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[13px]">{metric.calculo.expresion}</code>
                    ) : (
                      <>
                        {names.get(metric.calculo.metrica) ?? metric.calculo.metrica}, solo de{" "}
                        {Object.entries(metric.calculo.filtros)
                          .map(([dimension, values]) => `${values.length} ${dimension === "cuenta" ? "cuentas" : dimension === "diario" ? "diarios" : dimension}`)
                          .join(" y ")}
                      </>
                    )}
                  </p>
                  {metric.descripcion && metric.descripcion !== metric.nombre ? <p className="mt-1 text-sm text-muted-foreground">{metric.descripcion}</p> : null}
                </div>
                <DeleteMetric id={metric.id} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Métricas a medida</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Métricas propias de este cliente, combinando las del catálogo. Al guardarlas quedan disponibles en el editor de
          informes y en el asistente, sin desplegar nada.
        </p>
      </header>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Metrics />
      </Suspense>
    </div>
  );
}
