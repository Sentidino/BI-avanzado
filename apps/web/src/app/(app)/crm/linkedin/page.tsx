import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { attempt } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { getDraft, listAuthors, recentDrafts } from "@/lib/linkedin";
import { APPROACHES, OBJECTIVES } from "@/lib/linkedin-check";
import { hasRole } from "@/lib/roles";
import { requireModuleData } from "@/lib/scope";
import { getCurrentUser } from "@/lib/session";

import { Authors } from "./authors";
import { Drafts } from "./drafts";
import { NewForm } from "./new-form";

export const metadata: Metadata = { title: "Publicaciones de LinkedIn" };
// Claude puede tardar: la generación se ejecuta en esta ruta.
export const maxDuration = 120;

const STATES = { borrador: "Borrador", elegido: "Elegido", publicado: "Publicado", descartado: "Descartado" } as const;

async function Content({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  const allowed = await attempt(requireModuleData("crm"));
  if (!allowed.ok) return <DashboardError message={allowed.error} retryHref="/crm/linkedin" />;
  const admin = hasRole(user.role, "cliente_admin");
  const id = /^\d{1,12}$/.test(params.id ?? "") ? Number(params.id) : null;
  const [authors, everyAuthor, history, draft] = await Promise.all([
    listAuthors(user.tenantId),
    admin ? listAuthors(user.tenantId, true) : Promise.resolve([]),
    recentDrafts(user.tenantId),
    id ? getDraft(user.tenantId, id) : Promise.resolve(null),
  ]);
  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      {draft ? (
        <section aria-labelledby="borradores" className="grid gap-3">
          <SectionTitle
            id="borradores"
            title={`Borradores: ${draft.entrada.tema}`}
            lead={`${draft.autor ?? "Autor eliminado"} · ${OBJECTIVES[draft.entrada.objetivo]} · ${draft.entrada.publico}. Estado: ${STATES[draft.estado]}. Edita el que prefieras, elígelo y publícalo desde LinkedIn.`}
          />
          <Drafts key={draft.id} draft={draft} />
        </section>
      ) : id ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">No se encuentra ese borrador.</p>
      ) : null}

      <section aria-labelledby="nueva" className="grid gap-3">
        <SectionTitle
          id="nueva"
          title="Nueva publicación"
          lead="Claude prepara tres borradores distintos: una pregunta operativa, un criterio práctico y una idea para abrir conversación. Antes de enviar el encargo se comprueba que no nombra clientes, empresas ni contactos del CRM."
        />
        {authors.length ? (
          <NewForm authors={authors} />
        ) : (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
            {admin ? "Añade primero un autor más abajo: una persona o la página de la empresa." : "Aún no hay autores. La administración puede añadirlos en esta misma pantalla."}
          </p>
        )}
      </section>

      {history.length ? (
        <section aria-labelledby="historial" className="grid gap-3">
          <SectionTitle id="historial" title="Últimos borradores" />
          <ul className="grid gap-1 text-sm">
            {history.map((row) => (
              <li key={row.id} className="flex flex-wrap gap-x-2">
                <Link href={`/crm/linkedin?id=${row.id}`} className="font-medium underline-offset-4 hover:underline">
                  {row.entrada.tema}
                </Link>
                <span className="text-muted-foreground">
                  · {row.autor ?? "Autor eliminado"} · {STATES[row.estado]}
                  {row.elegido !== null ? ` (${APPROACHES[row.salida.borradores[row.elegido]!.enfoque].toLowerCase()})` : ""} · {formatDateTime(row.creado)}
                  {row.usuario ? ` · ${row.usuario}` : ""}
                </span>
                {row.enlace ? (
                  <a href={row.enlace} target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:underline">
                    Ver en LinkedIn
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {admin ? (
        <section aria-labelledby="autores" className="grid gap-3">
          <SectionTitle id="autores" title="Autores" lead="Personas que publican en su perfil o la página de la empresa, con su forma de escribir." />
          <Authors authors={everyAuthor} />
        </section>
      ) : null}
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Publicaciones de LinkedIn" lead="Borradores para abrir conversaciones con quien decide. La app prepara y guarda; publicar se hace en LinkedIn." />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
