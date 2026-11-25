import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { NatureBadge, SeverityBadge } from "@/components/bi-plus/badges";
import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getLatestRun, listFindings } from "@/lib/bi-plus";
import { FINDING_STATUS_LABELS, SEVERITIES, SEVERITY_LABELS } from "@/lib/bi-plus-labels";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Hallazgos" };

type Search = {
  estado?: string;
  severidad?: string;
  regla?: string;
  orden?: string;
  pagina?: string;
};
const ORDERS = {
  severidad: "Más graves primero",
  importe: "Mayor importe",
  actualizado: "Últimos cambios",
} as const;
const OPEN_STATES = ["abierto", "en_revision", "confirmado", "accion_pendiente", "pendiente_verificacion"];

const field = "h-9 rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

async function Findings({ search }: { search: Promise<Search> }) {
  const params = await search;
  const user = await getCurrentUser();
  const onlyOpen = params.estado === undefined;
  const estado = onlyOpen ? OPEN_STATES : params.estado && params.estado in FINDING_STATUS_LABELS ? [params.estado] : [];
  const severidad = params.severidad && (SEVERITIES as readonly string[]).includes(params.severidad) ? [params.severidad] : [];
  const orden = params.orden && params.orden in ORDERS ? params.orden : "severidad";
  const pagina = Math.max(1, Number.parseInt(params.pagina ?? "1", 10) || 1);
  const loaded = await attempt(
    Promise.all([
      listFindings(user.tenantId, {
        estado,
        severidad,
        regla: params.regla ? [params.regla] : [],
        orden,
        pagina,
      }),
      getLatestRun(user.tenantId),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/hallazgos" />;
  const [list, { ejecucion }] = loaded.data;
  const pages = Math.max(1, Math.ceil(list.total / list.por_pagina));
  const link = (page: number) => {
    const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value) as [string, string][]);
    query.set("pagina", String(page));
    return `/bi-plus/hallazgos?${query}`;
  };
  return (
    <div className="grid gap-6">
      {!ejecucion ? (
        <Alert>
          <AlertTitle>Todavía no hay hallazgos</AlertTitle>
          <AlertDescription>
            <p>Aparecerán aquí cuando se ejecute la primera revisión desde el Centro de auditoría.</p>
            <p className="mt-2">
              <Link href="/bi-plus" className="font-medium text-foreground underline underline-offset-4">
                Ir al Centro de auditoría
              </Link>
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Filtros de hallazgos">
        <label className="grid gap-1 text-[13px] font-medium">
          Estado
          <select name="estado" defaultValue={onlyOpen ? "" : (params.estado ?? "")} className={field}>
            <option value="">Pendientes de resolver</option>
            {Object.entries(FINDING_STATUS_LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Severidad
          <select name="severidad" defaultValue={params.severidad ?? ""} className={field}>
            <option value="">Todas</option>
            {SEVERITIES.map((id) => (
              <option key={id} value={id}>
                {SEVERITY_LABELS[id]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Orden
          <select name="orden" defaultValue={orden} className={field}>
            {Object.entries(ORDERS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={cn(field, "cursor-pointer px-4 font-medium hover:bg-muted")}>
          Filtrar
        </button>
      </form>

      {list.hallazgos.length === 0 ? (
        ejecucion ? (
          <p className="text-sm text-muted-foreground">Ningún hallazgo con estos filtros.</p>
        ) : null
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[900px] text-sm">
            <caption className="sr-only">Hallazgos de la auditoría contable</caption>
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-4 py-2 font-medium">
                  Hallazgo
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Severidad
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Estado
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Importe observado
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Actualizado
                </th>
              </tr>
            </thead>
            <tbody>
              {list.hallazgos.map((item) => (
                <tr key={item.id} className="border-b last:border-0">
                  <th scope="row" className="grid gap-1 px-4 py-3 text-left font-medium">
                    <Link href={`/bi-plus/hallazgos/${item.id}`} className="underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 outline-none">
                      {item.titulo}
                    </Link>
                    <span className="flex flex-wrap items-center gap-2 text-xs font-normal text-muted-foreground">
                      {item.regla} · {item.empresa ?? "Sin empresa"}
                      <NatureBadge nature={item.naturaleza} />
                    </span>
                    {item.no_reaparece && item.estado !== "cerrado" ? (
                      <span className="text-xs font-normal text-muted-foreground">No ha vuelto a salir en la última revisión: pendiente de cerrar con evidencia.</span>
                    ) : null}
                  </th>
                  <td className="px-4 py-3">
                    <SeverityBadge severity={item.severidad} />
                  </td>
                  <td className="px-4 py-3">{FINDING_STATUS_LABELS[item.estado]}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{item.importe_observado === null ? "No evaluable" : formatEurosExact(item.importe_observado)}</td>
                  <td className="px-4 py-3">{item.responsable ?? "Sin asignar"}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{item.vence ? formatDate(item.vence) : "—"}{item.vencido ? <strong className="ml-2 font-medium text-destructive">Vencido</strong> : null}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{formatDate(item.actualizado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 ? (
        <nav aria-label="Páginas" className="flex items-center gap-3 text-sm">
          {pagina > 1 ? (
            <Link href={link(pagina - 1)} className="underline underline-offset-4">
              Anterior
            </Link>
          ) : null}
          <span className="text-muted-foreground">
            Página {pagina} de {pages} · {list.total} hallazgos
          </span>
          {pagina < pages ? (
            <Link href={link(pagina + 1)} className="underline underline-offset-4">
              Siguiente
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Hallazgos" lead="Lo que han encontrado los controles, separado en errores confirmados, anomalías pendientes de revisión y oportunidades de mejora." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Findings search={searchParams} />
      </Suspense>
    </div>
  );
}
