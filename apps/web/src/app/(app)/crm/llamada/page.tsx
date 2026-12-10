import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import { ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { money, NOT_EVALUABLE } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { alertText } from "@/lib/crm-alert-text";
import { alertAudience } from "@/lib/crm-alerts";
import { getCallContext, getCallOptions, type CallActivity, type CallContext, type CallOption } from "@/lib/crm-call";
import { evidenceRefs } from "@/lib/crm-call-check";
import { latestPrep } from "@/lib/crm-call-prep";
import { attempt } from "@/lib/engine";
import { formatDate, formatInteger, formatPercent } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

import { Picker } from "./picker";
import { PrepPanel } from "./prep-panel";

export const metadata: Metadata = { title: "Preparar la llamada" };
// Claude puede tardar: la acción de preparar el guion se ejecuta en esta ruta.
export const maxDuration = 120;

/** «Cliente», o el nombre escrito en la ficha sin cuenta vinculada en Odoo. */
function account(option: { cliente_asociado: boolean; empresa: string | null }): string {
  if (option.cliente_asociado) return option.empresa ?? "cliente asociado";
  return option.empresa ? `«${option.empresa}», sin cliente asociado` : "sin cliente asociado";
}

function optionLabel(option: CallOption): string {
  const parts = [option.nombre ?? `Oportunidad n.º ${option.id}`, account(option), option.comercial ?? "sin comercial", option.importe === null ? "sin importe" : money(option.importe)];
  return `${option.accion_hoy ? "● " : ""}${parts.join(" · ")}`;
}

const pct = (value: string | null) => (value === null ? "desconocida" : formatPercent(value));
const days = (value: number | null) => (value === null ? NOT_EVALUABLE : `${formatInteger(value)} ${value === 1 ? "día" : "días"}`);

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2 py-1.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function Card({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid content-start gap-2 rounded-xl border bg-card p-4">
      <h2 id={id} className="text-sm font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Activities({ title, items, empty }: { title: string; items: CallActivity[]; empty: string }) {
  return (
    <div className="grid gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {items.length ? (
        <ul className="grid gap-1">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap gap-x-2">
              <span className="font-medium">{item.resumen ?? item.tipo ?? "Actividad"}</span>
              <span className="text-muted-foreground">
                {item.fecha_realizada
                  ? `hecha el ${formatDate(item.fecha_realizada)}`
                  : item.fecha_limite
                    ? `${item.dias_vencida ? "venció" : "vence"} el ${formatDate(item.fecha_limite)}${item.dias_vencida ? `, hace ${days(item.dias_vencida)}` : ""}`
                    : "sin fecha"}
                {item.responsable ? ` · ${item.responsable}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}

function refLabels(context: CallContext): Record<string, string> {
  const labels: Record<string, string> = { ficha: "Ficha de la oportunidad", cliente: "Cliente", historico: "Histórico" };
  const { actividad, ficha, candidatos } = context;
  for (const item of [...actividad.vencidas, ...actividad.pendientes, ...actividad.realizadas]) labels[`actividad:${item.id}`] = `Actividad «${item.resumen ?? item.tipo ?? item.id}»`;
  for (const quote of ficha.presupuestos) labels[`presupuesto:${quote.id}`] = `Presupuesto ${quote.nombre ?? quote.id}`;
  for (const alert of candidatos) labels[`aviso:${alert.id}`] = `Aviso «${alertText(alert, null).titulo}»`;
  // Solo las referencias que existen: el servidor ya rechaza las demás.
  return Object.fromEntries(evidenceRefs(context).map((ref) => [ref, labels[ref] ?? ref]));
}

async function Detail({ tenantId, op }: { tenantId: string; op: number }) {
  const audience = await alertAudience();
  const loaded = await attempt(getCallContext(tenantId, audience, op));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={`/crm/llamada?op=${op}`} />;
  const context = loaded.data;
  if (!context) {
    return <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Esa oportunidad no existe, está cerrada o no es de tu cartera. Elige otra en la lista.</p>;
  }
  const { ficha, actividad, cliente, historico } = context;
  const historica = ficha.probabilidades.historica;
  const saved = await latestPrep(tenantId, ficha.id);
  const losses = historico.perdidas_del_comercial;
  return (
    <div className="grid gap-4">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>Datos a {formatDate(context.corte)}, según la última sincronización con Odoo.</span>
        {ficha.url_odoo ? (
          <a href={ficha.url_odoo} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline">
            Abrir en Odoo
            <ExternalLink aria-hidden className="size-3.5 text-muted-foreground" />
            <span className="sr-only">(se abre en otra pestaña)</span>
          </a>
        ) : null}
      </p>
      <PrepPanel oportunidad={ficha.id} initial={saved} corte={context.corte} refLabels={refLabels(context)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card id="ficha" title="Ficha">
          <dl className="divide-y text-sm">
            <Row label="Oportunidad">{ficha.nombre ?? `n.º ${ficha.id}`}</Row>
            <Row label="Etapa">
              {ficha.etapa ?? "Sin etapa"} · {days(ficha.dias_en_etapa)} en ella
            </Row>
            <Row label="Comercial">
              {ficha.comercial ?? "Sin comercial"}
              {ficha.equipo ? ` · ${ficha.equipo}` : ""}
            </Row>
            <Row label="Importe">
              <span className="tabular">{ficha.importe === null ? "Sin importe" : money(ficha.importe)}</span>
            </Row>
            <Row label="Probabilidad">
              <span className="tabular">{pct(ficha.probabilidades.oportunidad)}</span> en la oportunidad · automática de Odoo{" "}
              <span className="tabular">{pct(ficha.probabilidades.automatica_odoo)}</span>
            </Row>
            <Row label="Referencia histórica">
              {historica.tasa === null ? (
                "Sin decisiones en los últimos 12 meses"
              ) : (
                <>
                  <span className="tabular">{formatPercent(Number(historica.tasa) * 100)}</span> de éxito {historica.nivel === "equipo" ? `del equipo ${historica.equipo}` : "de la empresa"} (n = {formatInteger(historica.n)})
                </>
              )}
            </Row>
            <Row label="Abierta">
              {days(ficha.dias_abierta)}
              {ficha.creada ? `, desde el ${formatDate(ficha.creada)}` : ""}
            </Row>
            <Row label="Cierre previsto">{ficha.cierre_previsto ? formatDate(ficha.cierre_previsto) : "Sin fecha: fuera de la previsión fechada"}</Row>
            <Row label="Origen">{[ficha.origen.origen, ficha.origen.medio, ficha.origen.campana].filter(Boolean).join(" · ") || "Sin origen registrado"}{ficha.origen.referido ? ` · referido por ${ficha.origen.referido}` : ""}</Row>
            <Row label="Presupuestos">
              {ficha.presupuestos.length
                ? ficha.presupuestos.map((quote) => (
                    <span key={quote.id} className="block">
                      {quote.nombre ?? `n.º ${quote.id}`} · {quote.estado ?? "—"} · <span className="tabular">{money(quote.importe_sin_iva)}</span> sin IVA
                    </span>
                  ))
                : "Ninguno"}
            </Row>
            <Row label="Canales">
              {[ficha.canales.telefono ? "teléfono" : null, ficha.canales.correo ? "correo" : null].filter(Boolean).join(" y ") || "Ninguno registrado"}
              {!ficha.canales.telefono ? " (falta teléfono)" : ""}
            </Row>
          </dl>
        </Card>
        <Card id="actividad" title="Actividad">
          <div className="grid gap-3 text-sm">
            <Activities title="Vencidas" items={actividad.vencidas} empty="Ninguna." />
            <Activities title="Pendientes" items={actividad.pendientes} empty="Ninguna: no hay próximo paso." />
            <Activities title="Realizadas" items={actividad.realizadas} empty="Sin actividad realizada registrada en el historial disponible." />
          </div>
        </Card>
        <Card id="cliente" title="Cliente">
          <dl className="divide-y text-sm">
            <Row label="Cuenta en Odoo">{cliente.cliente_asociado ? (cliente.empresa ?? "Asociada") : "Sin cliente asociado"}</Row>
            {!cliente.cliente_asociado && cliente.empresa ? <Row label="Nombre en la ficha">«{cliente.empresa}». Un nombre escrito no acredita la cuenta.</Row> : null}
            <Row label="Contacto">{cliente.contacto ?? "Sin contacto registrado"}</Row>
            <Row label="Pérdidas previas">
              {losses.n === 0
                ? "Ninguna del comercial en 12 meses"
                : `${losses.motivos.map((m) => `${m.motivo} (${formatInteger(m.n)})`).join(", ")}. n = ${formatInteger(losses.n)}${losses.n < 5 ? ": muestra pequeña, no atribuye una objeción" : ""}`}
            </Row>
          </dl>
          {context.limitaciones.length ? (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              {context.limitaciones.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

async function Call({ searchParams }: { searchParams: Promise<{ op?: string }> }) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  const op = /^\d{1,12}$/.test(params.op ?? "") ? Number(params.op) : null;
  await noteReportView(user, "crm-llamada", op ? { oportunidad: String(op) } : {});
  const audience = await attempt(alertAudience());
  if (!audience.ok) return <DashboardError message={audience.error} retryHref="/crm/llamada" />;
  if (audience.data.kind === "ninguno") {
    return (
      <p className="max-w-[72ch] rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
        «Preparar la llamada» trabaja con la cartera de cada comercial. Tu usuario no está vinculado a ningún comercial de Odoo. Un administrador puede vincularlo en{" "}
        <Link href="/ajustes/usuarios" className="underline underline-offset-4">
          Ajustes &gt; Usuarios
        </Link>
        .
      </p>
    );
  }
  const options = await attempt(getCallOptions(user.tenantId, audience.data));
  if (!options.ok) return <DashboardError message={options.error} retryHref="/crm/llamada" />;
  const marked = options.data.filter((option) => option.accion_hoy).length;
  return (
    <div className="grid gap-6">
      <div className="grid gap-1.5">
        <Picker options={options.data.map((option) => ({ id: option.id, label: optionLabel(option) }))} selected={op} />
        <p className="text-xs text-muted-foreground">
          {options.data.length === 0
            ? "No hay oportunidades abiertas."
            : `${formatInteger(options.data.length)} abiertas. Con ● las ${formatInteger(marked)} que están en «Acción de hoy», primero; después, por importe.`}
        </p>
      </div>
      {op ? (
        <Suspense key={op} fallback={<DashboardSkeleton />}>
          <Detail tenantId={user.tenantId} op={op} />
        </Suspense>
      ) : null}
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ op?: string }> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Preparar la llamada" lead="Qué conseguir en la conversación, cómo abrirla y qué preguntar. Claude prepara el guion con la ficha de Odoo." />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Call searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
