import { Download, ExternalLink, Pencil, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDateTime } from "@/lib/format";
import { listReports, listVersions } from "@/lib/reports/store";
import { BI_PLUS_TEMPLATES } from "@/lib/reports/bi-plus-templates";
import { listTemplates } from "@/lib/reports/templates";
import { hasRole } from "@/lib/roles";
import { attempt } from "@/lib/engine";
import { requireRole } from "@/lib/session";

import { ApplyBiPlusTemplateButton, ApplyTemplateButton, DuplicateButton, ImportForm, RemoveButton, RestoreButton } from "./forms";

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

/** Plantillas por sector. Las aplica Sentidiño al dar de alta al cliente. */
async function Templates() {
  const user = await requireRole("cliente_admin");
  if (!hasRole(user.role, "sentidino_admin")) return null;
  const loaded = await attempt(listTemplates(user.tenantId));
  if (!loaded.ok || loaded.data.length === 0) return null;
  return (
    <section aria-labelledby="plantillas" className="grid gap-3">
      <div>
        <h2 id="plantillas" className="text-xl font-semibold tracking-tight">Plantillas por sector</h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
          Un punto de partida según a qué se dedica el cliente: crea sus informes y sus métricas propias. Después se editan como
          cualquier otro informe.
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {loaded.data.map((template) => (
          <li key={template.id} className="grid content-start gap-3 rounded-xl border bg-card p-5">
            <div>
              <h3 className="text-base font-semibold tracking-tight">{template.nombre}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{template.descripcion}</p>
              <p className="mt-2 text-[13px] text-muted-foreground">
                {template.informes.length} {template.informes.length === 1 ? "informe" : "informes"}
                {template.metricas.length ? ` · métricas: ${template.metricas.map((metric) => metric.nombre).join(", ")}` : ""}
              </p>
            </div>
            <ApplyTemplateButton id={template.id} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Plantillas de informe de Sentidiño BI+: solo configuración, las crea el administrador del cliente. */
async function BiPlusTemplates() {
  const user = await requireRole("cliente_admin");
  if (!user.modules.includes("bi_plus")) return null;
  return (
    <section aria-labelledby="plantillas-bi-plus" className="grid gap-3">
      <div>
        <h2 id="plantillas-bi-plus" className="text-xl font-semibold tracking-tight">Plantillas de BI+</h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">
          Informes de auditoría, cierre, fiscalidad y plan de mejora. Cada uno lleva su contexto y sus limitaciones, y cada vez que
          se abre queda anotado con qué corte de datos y qué reglas se generó.
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {BI_PLUS_TEMPLATES.map((template) => (
          <li key={template.id} className="grid content-start gap-3 rounded-xl border bg-card p-5">
            <div>
              <h3 className="text-base font-semibold tracking-tight">{template.nombre}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{template.uso}</p>
            </div>
            <ApplyBiPlusTemplateButton id={template.id} />
          </li>
        ))}
      </ul>
    </section>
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
      <Suspense fallback={null}>
        <BiPlusTemplates />
      </Suspense>
      <Suspense fallback={null}>
        <Templates />
      </Suspense>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Reports />
      </Suspense>
    </div>
  );
}
