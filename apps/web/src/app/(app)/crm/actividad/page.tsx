import { AllCompaniesNotice } from "@/components/app-shell/company-notice";
import type { Metadata } from "next";
import { Suspense } from "react";

import { StageChart } from "@/components/crm/charts";
import { DataTable } from "@/components/data-table/data-table";
import { count, isPreset, many, NOT_EVALUABLE, percent, PeriodLinks, Tile } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit-view";
import { getCrmConversion, getCrmFunnel } from "@/lib/crm";
import { attempt } from "@/lib/engine";
import { formatDate, formatDecimal } from "@/lib/format";
import { presetRange, todayInMadrid, type PresetId } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Actividad comercial" };

const PATH = "/crm/actividad";
type Raw = Record<string, string | string[] | undefined>;

const days = (value: number | null) => (value === null ? NOT_EVALUABLE : `${formatDecimal(value)} días`);

async function Activity({ searchParams }: { searchParams: Promise<Raw> }) {
  const user = await getCurrentUser();
  const raw = await searchParams;
  const preset: PresetId = isPreset(raw.periodo) ? raw.periodo : "trimestre";
  await noteReportView(user, "crm-actividad", raw);
  const period = presetRange(preset, todayInMadrid());
  const loaded = await attempt(Promise.all([getCrmFunnel(user.tenantId, period), getCrmConversion(user.tenantId, period)]));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={PATH} />;
  const [funnel, conversion] = loaded.data;
  const stalled = conversion.estancadas;
  return (
    <div className="grid gap-10">
      <PeriodLinks path={PATH} current={preset} />

      <section aria-labelledby="embudo" className="grid gap-3">
        <SectionTitle id="embudo" title="Embudo del periodo" lead={`Del ${formatDate(funnel.periodo.desde)} al ${formatDate(funnel.periodo.hasta)}. Cada hito se cuenta por su propia fecha: no es la conversión de una misma cohorte.`} />
<div className="grid gap-4 rounded-xl border bg-card p-5 shadow-xs lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <StageChart stages={funnel.etapas.map((stage) => ({ nombre: stage.nombre, real: stage.real }))} />
          <dl className="grid content-start gap-3 text-sm">
            {funnel.etapas.map((stage) => (
              <div key={stage.id}>
                <dt className="font-medium">
                  {stage.nombre}: <span className="tabular">{count(stage.real)}</span>
                </dt>
                <dd className="text-muted-foreground">{stage.nota}</dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="text-sm text-muted-foreground">Reuniones realizadas: {funnel.reuniones_motivo} No hay objetivos por etapa: el cumplimiento por etapa es «No evaluable».</p>
      </section>

      <section aria-labelledby="origen" className="grid gap-3">
        <SectionTitle id="origen" title="Conversión por origen" lead="Leads creados en el periodo y cuántos de ellos han llegado a oportunidad o se han ganado. Con pocos casos, la comparación no es concluyente." />
        {funnel.por_origen.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">No hay leads en el periodo.</p>
        ) : (
          <DataTable
            caption="Conversión por origen de los leads del periodo"
            rowKey="origen"
            defaultSort={{ id: "leads", desc: true }}
            columns={[
              { id: "origen", label: "Origen", kind: "text", hideable: false },
              { id: "leads", label: "Leads (n)", kind: "int" },
              { id: "cualificadas", label: "Cualificadas", kind: "int" },
              { id: "ganadas", label: "Ganadas", kind: "int" },
              { id: "conversion", label: "Conversión", kind: "percent" },
            ]}
            rows={funnel.por_origen.map((row) => ({ ...row }))}
          />
        )}
      </section>

      <section aria-labelledby="conversion" className="grid gap-3">
        <SectionTitle id="conversion" title="Dónde se frena la venta" lead="Oportunidades cerradas en el periodo, por fecha de cierre." />
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Tasa de éxito" value={percent(conversion.exito.tasa)} note={`${many(conversion.exito.ganadas, "ganada", "ganadas")} y ${many(conversion.exito.perdidas, "perdida", "perdidas")}`} />
          <Tile label="Ciclo de las ganadas (mediana)" value={days(conversion.ciclo_dias.ganadas.mediana)} note={`n = ${conversion.ciclo_dias.ganadas.n} · media ${days(conversion.ciclo_dias.ganadas.media)}`} />
          <Tile label="Ciclo de las perdidas (mediana)" value={days(conversion.ciclo_dias.perdidas.mediana)} note={`n = ${conversion.ciclo_dias.perdidas.n}`} />
          <Tile label="Motivos de pérdida" value={count(conversion.motivos_perdida.length)} note={conversion.motivos_perdida.slice(0, 3).map((m) => `${m.motivo} (${m.n}${m.caso_aislado ? ", caso aislado" : ""})`).join(" · ") || undefined} />
        </dl>
      </section>

      <section aria-labelledby="estancadas" className="grid gap-3">
        <SectionTitle id="estancadas" title="Operaciones que requieren seguimiento" lead={`Abiertas sin avanzar de etapa en más de ${stalled.umbral_dias} días, de mayor a menor importe. ${stalled.criterio}`} />
        {stalled.operaciones.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Ninguna oportunidad abierta lleva más de {stalled.umbral_dias} días sin avanzar.</p>
        ) : (
          <DataTable
            caption="Oportunidades estancadas"
            rowKey="id"
            search="Buscar oportunidad, etapa o comercial"
            exportName="oportunidades-estancadas"
            defaultSort={{ id: "importe", desc: true }}
            columns={[
              { id: "oportunidad", label: "Oportunidad", kind: "link", hideable: false },
              { id: "etapa", label: "Etapa", kind: "text" },
              { id: "comercial", label: "Comercial", kind: "text" },
              { id: "importe", label: "Importe", kind: "money" },
              { id: "dias", label: "Días sin avance", kind: "int" },
              { id: "vencidas", label: "Tareas vencidas", kind: "int" },
              { id: "proxima", label: "Primera pendiente", kind: "date" },
              { id: "ultima", label: "Última hecha", kind: "date", hidden: true },
              { id: "canales", label: "Canales", kind: "text" },
            ]}
            rows={stalled.operaciones.map((row) => ({
              id: row.id,
              oportunidad: { text: row.nombre ?? `n.º ${row.id}`, href: row.url_odoo },
              etapa: row.etapa,
              comercial: row.comercial ?? "Sin asignar",
              importe: row.importe,
              dias: row.dias_sin_avance,
              vencidas: row.actividades_vencidas,
              proxima: row.proxima_actividad,
              ultima: row.ultima_actividad_realizada,
              canales: [row.tiene_correo ? "Correo" : null, row.tiene_telefono ? "Teléfono" : null].filter(Boolean).join(" y ") || "Ninguno registrado",
            }))}
          />
        )}
      </section>
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/crm/actividad">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Actividad comercial" lead="Qué entra en el embudo, por dónde, qué se gana y qué se ha quedado parado." />
      <Suspense fallback={<DashboardSkeleton />}>
        <AllCompaniesNotice what="Parte del CRM (previsión de contratación, actividad, informes comerciales y avisos)" detail="Las cifras que salen del catálogo de métricas sí son solo de la empresa seleccionada." />
        <Activity searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
