import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import { ExternalLink, PhoneCall } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { money } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { alertText } from "@/lib/crm-alert-text";
import { alertAudience, getCrmAlerts, type AlertCard } from "@/lib/crm-alerts";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

import { CardActions } from "./card-actions";

export const metadata: Metadata = { title: "Acción de hoy" };

const PRIORITY: Record<AlertCard["prioridad"], { label: string; className: string }> = {
  alta: { label: "Prioridad alta", className: "bg-destructive/10 text-destructive" },
  media: { label: "Prioridad media", className: "bg-amber-500/10 text-amber-800 dark:text-amber-300" },
  baja: { label: "Prioridad baja", className: "bg-muted text-muted-foreground" },
};

function Card({ card, showOwner }: { card: AlertCard; showOwner: boolean }) {
  const opportunity = card.oportunidad;
  const texts = card.senales.map((signal) => ({ signal, text: alertText(signal, opportunity) }));
  const main = texts[0]!.text;
  const name = opportunity ? (opportunity.nombre ?? `Oportunidad n.º ${opportunity.id}`) : null;
  const headingId = `aviso-${card.clave.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <li className="grid gap-3 rounded-xl border bg-card p-4" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={cn("rounded-full px-2 py-0.5 font-medium", PRIORITY[card.prioridad].className)}>{PRIORITY[card.prioridad].label}</span>
        {showOwner && opportunity?.comercial ? <span className="text-muted-foreground">{opportunity.comercial}</span> : null}
      </div>
      <div className="grid gap-1">
        <h3 id={headingId} className="text-base font-semibold tracking-tight">
          {main.titulo}
        </h3>
        {opportunity ? (
          <p className="text-sm text-muted-foreground">
            {opportunity.url_odoo ? (
              <a href={opportunity.url_odoo} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline">
                {name}
                <ExternalLink aria-hidden className="size-3.5 text-muted-foreground" />
                <span className="sr-only">(abre en Odoo)</span>
              </a>
            ) : (
              <span className="font-medium text-foreground">{name}</span>
            )}
            {" · "}
            {/* La cuenta vinculada en Odoo y el nombre escrito en la ficha no son lo mismo. */}
            {opportunity.cliente_asociado ? (opportunity.empresa ?? "cliente asociado") : opportunity.empresa ? `«${opportunity.empresa}», sin cliente asociado` : "sin cliente asociado"}
            {" · "}
            {opportunity.etapa ?? "sin etapa"}
            {" · "}
            <span className="tabular">{money(opportunity.importe)}</span>
          </p>
        ) : null}
      </div>
      <dl className="grid gap-2 text-sm">
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Por qué hoy</dt>
          <dd>
            <ul className="grid gap-1">
              {texts.map(({ signal, text }) => (
                <li key={signal.id}>{text.porQue}</li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Qué hacer</dt>
          <dd>{main.accion}</dd>
        </div>
        <div>
          <dt className="text-xs font-medium text-muted-foreground">Resultado que registrar</dt>
          <dd>{main.resultado}</dd>
        </div>
      </dl>
      {opportunity ? (
        <Link href={`/crm/llamada?op=${opportunity.id}`} className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline">
          <PhoneCall aria-hidden className="size-4" />
          Preparar la llamada
          <span className="sr-only">: {name}</span>
        </Link>
      ) : null}
      <CardActions ids={card.senales.map((s) => s.id)} label={`${main.titulo}${name ? ` · ${name}` : ""}`} />
    </li>
  );
}

async function Today() {
  const user = await getCurrentUser();
  await noteReportView(user, "crm-hoy", {});
  const audience = await attempt(alertAudience());
  if (!audience.ok) return <DashboardError message={audience.error} retryHref="/crm/hoy" />;
  if (audience.data.kind === "ninguno") {
    return (
      <p className="max-w-[72ch] rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
        «Acción de hoy» muestra los avisos de cada comercial. Tu usuario no está vinculado a ningún comercial de Odoo. Un administrador puede vincularlo en{" "}
        <Link href="/ajustes/usuarios" className="underline underline-offset-4">
          Ajustes &gt; Usuarios
        </Link>
        .
      </p>
    );
  }
  const loaded = await attempt(getCrmAlerts(user.tenantId, audience.data));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/crm/hoy" />;
  const data = loaded.data;
  const showOwner = audience.data.kind === "todos";
  const { alta, media, baja } = data.resumen;
  return (
    <div className="grid gap-8">
      <p className="text-sm text-muted-foreground">
        Corte: {formatDate(data.corte)}. {alta + media + baja === 0 ? "Nada pendiente." : `${alta} de prioridad alta, ${media} media y ${baja} baja.`} Marcar un aviso como hecho no cambia nada en
        Odoo: registra allí el resultado.
      </p>
      {data.tarjetas.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">No hay avisos abiertos. Las reglas se vuelven a evaluar cada vez que abres esta página.</p>
      ) : (
        <ol className="grid gap-3" aria-label="Avisos de hoy, por orden de prioridad">
          {data.tarjetas.map((card) => (
            <Card key={card.clave} card={card} showOwner={showOwner} />
          ))}
        </ol>
      )}
      {data.pospuestas.length > 0 ? (
        <section aria-labelledby="pospuestas" className="grid gap-2">
          <SectionTitle id="pospuestas" title="Pospuestos" lead="Vuelven a la lista en la fecha elegida." />
          <ul className="grid gap-1 text-sm">
            {data.pospuestas.map((card) => {
              const text = alertText(card.senales[0]!, card.oportunidad);
              return (
                <li key={card.clave} className="flex flex-wrap gap-x-2">
                  <span className="font-medium">{text.titulo}</span>
                  {card.oportunidad?.nombre ? <span className="text-muted-foreground">· {card.oportunidad.nombre}</span> : null}
                  <span className="text-muted-foreground">· hasta el {card.pospuesto_hasta ? formatDate(card.pospuesto_hasta) : "—"}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="reglas" className="grid gap-2 text-sm text-muted-foreground">
        <SectionTitle id="reglas" title="Cómo se eligen" />
        <p className="max-w-[72ch]">
          Tareas vencidas y cierres en {data.umbrales.cierre_dias} días sin camino claro son prioridad alta. Oportunidades paradas más de {data.umbrales.parada_dias} días,
          propuestas sin respuesta tras {data.umbrales.propuesta_dias} días, probabilidad de {data.umbrales.probabilidad_alta} % o más en las primeras etapas, fechas de cierre pasadas
          y previsión del mes por debajo del objetivo son prioridad media. Sin próximo paso o sin fecha de cierre, baja.
        </p>
        {data.limitaciones.length ? (
          <ul className="list-disc pl-5">
            {data.limitaciones.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Acción de hoy" lead="Con quién hablar hoy y para conseguir qué. Primero lo urgente." />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Today />
      </Suspense>
    </div>
  );
}
