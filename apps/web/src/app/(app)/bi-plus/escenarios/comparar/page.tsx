import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { StatementTable } from "@/components/bi-plus/statement-table";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { compareScenarios } from "@/lib/bi-plus";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Comparar escenarios" };

type Search = { ref?: string | string[] };

async function Comparison({ search }: { search: Promise<Search> }) {
  const raw = (await search).ref;
  const refs = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((ref) => /^\d{1,9}(:\d{1,5})?$/.test(ref)).slice(0, 4);
  if (refs.length < 2) {
    return (
      <Alert>
        <AlertTitle>Elige de 2 a 3 escenarios</AlertTitle>
        <AlertDescription>Marca los escenarios que quieras comparar en la lista de escenarios.</AlertDescription>
      </Alert>
    );
  }
  const user = await getCurrentUser();
  const loaded = await attempt(compareScenarios(user.tenantId, refs));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/escenarios" />;
  const data = loaded.data;
  const names = data.columnas.map((c) => `${c.nombre} (v${c.version})`);
  return (
    <div className="grid gap-8">
      <Alert>
        <AlertTitle>{data.etiqueta}</AlertTitle>
        <AlertDescription>
          Base «{data.base.nombre}» (corte {formatDate(data.base.corte)}), a un horizonte común de {data.horizonte_comun} meses. {data.nota}
        </AlertDescription>
      </Alert>

      <section aria-labelledby="metricas" className="grid gap-3">
        <SectionTitle id="metricas" title="Métricas" lead="Cada columna lleva su importe y, debajo, la diferencia con la primera." />
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
            <caption className="sr-only">Métricas de los escenarios comparados</caption>
            <thead>
              <tr className="border-b text-muted-foreground">
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Métrica
                </th>
                {names.map((name) => (
                  <th key={name} scope="col" className="px-3 py-2 text-right font-medium">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.metricas.map((metric) => (
                <tr key={metric.id} className="border-b last:border-0">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal">
                    {metric.nombre}
                  </th>
                  {data.columnas.map((column, index) => (
                    <td key={`${metric.id}-${column.id}-${column.version}`} className="px-3 py-1.5 text-right">
                      {formatEurosExact(column.metricas[metric.id] ?? "0")}
                      {index > 0 ? <span className="block text-xs text-muted-foreground">{formatEurosExact(column.diferencia[metric.id] ?? "0")} frente a la primera</span> : null}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <th scope="row" className="px-3 py-1.5 text-left font-normal">
                  Primer mes con déficit de caja
                </th>
                {data.columnas.map((column) => (
                  <td key={`deficit-${column.id}-${column.version}`} className="px-3 py-1.5 text-right">
                    {column.primer_deficit ?? "Ninguno"}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="series" className="grid gap-3">
        <SectionTitle id="series" title="Mes a mes" />
        <StatementTable caption="Caja al final de cada mes" periods={data.meses} rows={data.columnas.map((c, i) => ({ id: `caja-${c.id}-${c.version}`, label: names[i] ?? c.nombre, values: c.serie_caja }))} />
        <StatementTable caption="Resultado de cada mes" periods={data.meses} rows={data.columnas.map((c, i) => ({ id: `res-${c.id}-${c.version}`, label: names[i] ?? c.nombre, values: c.serie_resultado }))} />
      </section>

      <section aria-labelledby="difieren" className="grid gap-3">
        <SectionTitle id="difieren" title="Supuestos que difieren" lead="Solo los supuestos con valores distintos entre las columnas." />
        {data.supuestos_que_difieren.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Los supuestos son los mismos.</p>
        ) : (
          <ul className="grid gap-2">
            {data.supuestos_que_difieren.map((field) => (
              <li key={field} className="rounded-xl border bg-card p-4 text-[13px]">
                <span className="font-medium">{field}</span>
                <span className="ml-2 text-muted-foreground">
                  {data.columnas.map((c, i) => `${names[i]}: ${String(c.supuestos[field] ?? "histórico")}`).join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Comparar escenarios" lead="De 2 a 3 versiones de escenarios sobre la misma base, a un horizonte común. No son probabilidades." />
      <Link href="/bi-plus/escenarios" className="text-sm underline underline-offset-4">
        Volver a los escenarios
      </Link>
      <Suspense fallback={<DashboardSkeleton />}>
        <Comparison search={searchParams} />
      </Suspense>
    </div>
  );
}
