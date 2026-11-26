import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { RecommendationToPlan } from "@/components/bi-plus/recommendation-to-plan";
import { AskExpert } from "@/components/bi-plus/ask-expert";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getRecommendations } from "@/lib/bi-plus";
import { LEVEL_LABELS } from "@/lib/bi-plus-labels";
import type { Evidence, Recommendations } from "@/lib/bi-plus-schema";
import { attempt } from "@/lib/engine";
import { formatDate, formatInteger, formatValue } from "@/lib/format";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Mejoras y recomendaciones" };

type Recommendation = Recommendations["recomendaciones"][number];

const ROLES = {
  consultor: { title: "Como consultor: mejorar el negocio", lead: "Resultados, margen, caja y circulante." },
  auditor: { title: "Como auditor: poder fiarse de las cuentas", lead: "Calidad de los datos, control interno y fiscalidad." },
} as const;

const AREAS: Record<Recommendation["area"], string> = { resultados: "Resultados", liquidez: "Liquidez", fiabilidad: "Fiabilidad de los datos", control: "Control interno", fiscal: "Fiscalidad" };
const PRIORITY_TONE: Record<Recommendation["prioridad"], string> = { alta: "border-destructive/40 text-destructive", media: "border-status-warning/60 text-foreground", baja: "text-muted-foreground" };
const link = "font-medium text-foreground underline underline-offset-4 hover:no-underline";

function evidenceValue(evidence: Evidence): string {
  if (evidence.valor === null) return "No evaluable";
  if (typeof evidence.valor === "boolean") return evidence.valor ? "Sí" : "No";
  if (evidence.unidad === "booleano") return evidence.valor;
  return evidence.unidad === "unidades" ? formatInteger(Number(evidence.valor)) : formatValue(evidence.valor, evidence.unidad);
}

function Card({ item, empresa, canAct }: { item: Recommendation; empresa: number; canAct: boolean }) {
  return (
    <article aria-labelledby={item.id} className="grid min-w-0 gap-4 rounded-xl border bg-card p-5 shadow-xs">
      <header className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
          <span className={cn("rounded-full border px-2 py-0.5", PRIORITY_TONE[item.prioridad])}>Prioridad {LEVEL_LABELS[item.prioridad].toLowerCase()}</span>
          <span className="rounded-full border px-2 py-0.5 text-muted-foreground">{AREAS[item.area]}</span>
          <span className="text-muted-foreground tabular-nums">{item.id}</span>
        </div>
        <h3 id={item.id} className="text-lg font-semibold tracking-tight">
          {item.titulo}
        </h3>
        <p className="max-w-[75ch] text-sm leading-relaxed text-muted-foreground">{item.por_que}</p>
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <div>
          <h4 className="text-[13px] font-semibold">En qué se basa</h4>
          <dl className="mt-2 grid gap-1.5 text-sm">
            {item.evidencias.map((evidence) => (
              <div key={evidence.hecho} className="flex items-baseline justify-between gap-3 border-b border-dashed pb-1.5 last:border-0">
                <dt className="text-muted-foreground">{evidence.nombre}</dt>
                <dd className="font-semibold tabular-nums">{evidenceValue(evidence)}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h4 className="text-[13px] font-semibold">Qué hacer</h4>
          <ol className="mt-2 grid list-decimal gap-1.5 pl-5 text-sm leading-relaxed">
            {item.acciones.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </div>
      </div>

      <dl className="grid gap-2 text-[13px] sm:grid-cols-2">
        <div>
          <dt className="font-semibold">Cómo saber si funciona</dt>
          <dd className="mt-0.5 text-muted-foreground">{item.como_medir}</dd>
        </div>
        <div>
          <dt className="font-semibold">Límites de esta recomendación</dt>
          <dd className="mt-0.5 text-muted-foreground">{item.limitaciones}</dd>
        </div>
      </dl>

      <footer className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4 text-sm">
        {item.accion_id !== null ? (
          <Link href={`/bi-plus/plan/${item.accion_id}`} className={link}>
            Ya está en el plan de mejora
          </Link>
        ) : canAct ? (
          <RecommendationToPlan id={item.id} empresa={empresa} />
        ) : (
          <span className="text-muted-foreground">Un administrador puede llevarla al plan de mejora.</span>
        )}
        <Link href={item.enlace} className={link}>
          Ver el detalle
        </Link>
      </footer>
    </article>
  );
}

async function Board({ search }: { search: Promise<{ empresa?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const empresa = Number.parseInt(params.empresa ?? "", 10);
  const loaded = await attempt(getRecommendations(user.tenantId, Number.isInteger(empresa) && empresa >= 0 ? empresa : undefined));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/recomendaciones" />;
  const { empresas, empresa: company, recomendaciones, no_evaluables, evaluadas, periodo, motivo } = loaded.data;
  if (company === null) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay nada que recomendar</AlertTitle>
        <AlertDescription>{motivo}</AlertDescription>
      </Alert>
    );
  }
  const canAct = hasRole(user.role, "cliente_admin");
  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-[72ch] text-[13px] text-muted-foreground">
          <span className="font-medium text-foreground">{company.nombre}.</span> {formatInteger(recomendaciones.length)} de {formatInteger(evaluadas)} recomendaciones del catálogo aplican hoy
          {periodo ? `, con las cifras de ${formatDate(periodo.desde)} a ${formatDate(periodo.hasta)}` : ""}. Cada una se apoya en datos de la empresa; ninguna estima importes: el ahorro lo cuantifica quien la asume en el plan de mejora.
        </p>
        {empresas.length > 1 ? (
          <form method="get" className="flex items-end gap-2">
            <label className="grid gap-1 text-[13px] font-medium">
              Empresa
              <select name="empresa" defaultValue={company.id} className="h-9 rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                {empresas.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.nombre}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className="h-9 cursor-pointer rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
              Ver
            </button>
          </form>
        ) : null}
      </div>

      {(Object.keys(ROLES) as (keyof typeof ROLES)[]).map((role) => {
        const items = recomendaciones.filter((item) => item.rol === role);
        return (
          <section key={role} aria-label={ROLES[role].title} className="grid gap-4">
            <SectionTitle title={ROLES[role].title} lead={ROLES[role].lead} />
            {items.length > 0 ? items.map((item) => <Card key={item.id} item={item} empresa={company.id} canAct={canAct} />) : <p className="text-sm text-muted-foreground">Ninguna recomendación de este tipo aplica hoy con los datos disponibles.</p>}
          </section>
        );
      })}

      <AskExpert questions={["¿Qué tres cosas debería mejorar primero y por qué?", "¿Por dónde empiezo con la recomendación más urgente?", "¿Cómo sabré si las mejoras están funcionando?", "¿Qué recomendaciones no se han podido evaluar y qué falta?"]} />

      {no_evaluables.length > 0 ? (
        <section aria-label="Sin datos para evaluar" className="grid gap-3">
          <SectionTitle title="Sin datos para evaluar" lead="Estas recomendaciones no se han podido comprobar. No significa que no apliquen." />
          <ul className="grid gap-2 text-sm">
            {no_evaluables.map((item) => (
              <li key={item.id} className="rounded-xl border bg-card px-4 py-3">
                <span className="font-medium">{item.titulo}.</span> <span className="text-muted-foreground">{item.motivo}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <p className="max-w-[75ch] text-[13px] text-muted-foreground">
        Las recomendaciones son orientación de gestión a partir de la contabilidad sincronizada. No sustituyen al criterio de la asesoría fiscal o contable de la empresa.
      </p>
    </div>
  );
}

export default function RecommendationsPage({ searchParams }: { searchParams: Promise<{ empresa?: string }> }) {
  return (
    <div className="grid gap-8">
      <PageHeader title="Mejoras y recomendaciones" lead="Qué conviene hacer y por qué, con los datos que lo justifican y cómo comprobar después que ha funcionado." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Board search={searchParams} />
      </Suspense>
    </div>
  );
}
