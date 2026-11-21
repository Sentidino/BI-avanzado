import { Download, ExternalLink, Pencil, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { listReports, listVersions } from "@/lib/reports/store";
import { requireRole } from "@/lib/session";

import { DuplicateButton, ImportForm, RemoveButton, RestoreButton } from "./forms";

export const metadata: Metadata = { title: "Informes" };

async function Reports() {
  const user = await requireRole("cliente_admin");
  const reports = await listReports(user.tenantId);
  const histories = await Promise.all(
    reports.map((report) => (report.personalizado ? listVersions(user.tenantId, report.slug) : Promise.resolve([]))),
  );
  return (
    <ul className="grid gap-3">
      {reports.map((report, index) => {
        const versions = histories[index] ?? [];
        const href = report.dePartida ? `/${report.slug}` : `/informes/${report.slug}`;
        return (
          <li key={report.slug} className="rounded-xl border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold tracking-tight">
                  {report.titulo}
                  <Badge variant="secondary">{report.dePartida ? (report.personalizado ? "De partida, modificado" : "De partida") : "Propio"}</Badge>
                </h2>
                <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">{report.descripcion}</p>
                <p className="tabular mt-2 text-[13px] text-muted-foreground">
                  {report.elementos} elementos
                  {report.personalizado && report.actualizado
                    ? ` · versión ${report.version}, guardada el ${formatDateTime(report.actualizado)}`
                    : " · configuración original"}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link href={href}>
                    <ExternalLink aria-hidden className="size-3.5" />
                    Ver
                  </Link>
                </Button>
                <Button asChild size="sm">
                  <Link href={`/ajustes/informes/${report.slug}`}>
                    <Pencil aria-hidden className="size-3.5" />
                    Editar
                  </Link>
                </Button>
                <DuplicateButton slug={report.slug} />
                <Button asChild size="sm" variant="outline">
                  <a href={`/api/informes/${report.slug}`} download>
                    <Download aria-hidden className="size-3.5" />
                    Exportar JSON
                  </a>
                </Button>
              </div>
            </div>
            {report.personalizado ? (
              <details className="mt-4 border-t pt-3 text-sm">
                <summary className="cursor-pointer font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  Historial ({versions.length} {versions.length === 1 ? "versión" : "versiones"})
                </summary>
                <ol className="mt-2 divide-y">
                  {versions.map((version) => (
                    <li key={version.version} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                      <span className="min-w-0">
                        <span className="tabular font-medium">Versión {version.version}</span>
                        {version.version === report.version ? <span className="ml-2 text-[13px] text-muted-foreground">actual</span> : null}
                        <span className="block text-[13px] text-muted-foreground">
                          {formatDateTime(version.fecha)}
                          {version.autor ? ` · ${version.autor}` : ""}
                          {version.nota ? ` · ${version.nota}` : ""} · {version.elementos} elementos
                        </span>
                      </span>
                      {version.version === report.version ? null : <RestoreButton slug={report.slug} version={version.version} />}
                    </li>
                  ))}
                </ol>
                <div className="mt-3 border-t pt-3">
                  <RemoveButton
                    slug={report.slug}
                    label={report.dePartida ? "Restablecer" : "Borrar"}
                    warning={
                      report.dePartida
                        ? "Vuelve a la configuración original y se pierde este historial."
                        : "El informe y su historial se borran y no se pueden recuperar."
                    }
                  />
                </div>
              </details>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Informes</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Cada informe es una configuración que se puede exportar, importar en otro cliente y devolver a una versión anterior.
          Guardar un informe no requiere desplegar nada.
        </p>
        <Button asChild size="sm" className="mt-4">
          <Link href="/ajustes/informes/nuevo">
            <Plus aria-hidden className="size-3.5" />
            Nuevo informe
          </Link>
        </Button>
      </header>
      <section aria-labelledby="importar" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="importar" className="text-base font-semibold tracking-tight">Importar un informe</h2>
        <p className="mt-1 mb-4 max-w-[70ch] text-sm text-muted-foreground">
          Se comprueba el formato y que todas sus métricas existan en el catálogo antes de guardarlo. Si el identificador ya
          existe, se guarda como versión nueva de ese informe.
        </p>
        <ImportForm />
      </section>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Reports />
      </Suspense>
    </div>
  );
}
