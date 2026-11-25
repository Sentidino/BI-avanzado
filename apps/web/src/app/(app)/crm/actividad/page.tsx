import { ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { StageChart } from "@/components/crm/charts";
import { count, isPreset, many, money, NOT_EVALUABLE, percent, PeriodLinks, Tile } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit";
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
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[560px] text-sm">
              <caption className="sr-only">Conversión por origen de los leads del periodo</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">Origen</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Leads (n)</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Cualificadas</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Ganadas</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Conversión</th>
                </tr>
              </thead>
              <tbody>
                {funnel.por_origen.map((row) => (
                  <tr key={row.origen} className="border-b last:border-0">
                    <th scope="row" className="px-4 py-2 text-left font-medium">{row.origen}</th>
                    <td className="tabular px-4 py-2 text-right">{count(row.leads)}</td>
                    <td className="tabular px-4 py-2 text-right">{count(row.cualificadas)}</td>
                    <td className="tabular px-4 py-2 text-right">{count(row.ganadas)}</td>
                    <td className="tabular px-4 py-2 text-right">{percent(row.conversion)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[900px] text-sm">
              <caption className="sr-only">Oportunidades estancadas</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">Oportunidad</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Etapa</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Comercial</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Importe</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Días sin avance</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Actividad</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Canales</th>
                </tr>
              </thead>
              <tbody>
                {stalled.operaciones.map((row) => (
                  <tr key={row.id} className="border-b align-top last:border-0">
                    <th scope="row" className="px-4 py-2 text-left font-medium">
                      {row.url_odoo ? (
                        <a href={row.url_odoo} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:underline">
                          {row.nombre ?? `n.º ${row.id}`}
                          <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="sr-only">(abre en Odoo)</span>
                        </a>
                      ) : (
                        (row.nombre ?? `n.º ${row.id}`)
                      )}
                    </th>
                    <td className="px-4 py-2">{row.etapa ?? "—"}</td>
                    <td className="px-4 py-2">{row.comercial ?? "Sin asignar"}</td>
                    <td className="tabular px-4 py-2 text-right">{money(row.importe)}</td>
                    <td className="tabular px-4 py-2 text-right">{count(row.dias_sin_avance)}</td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {row.actividades_vencidas > 0 ? <span className="font-medium text-destructive">{row.actividades_vencidas} vencida{row.actividades_vencidas > 1 ? "s" : ""}. </span> : null}
                      {row.proxima_actividad ? `Primera pendiente: ${formatDate(row.proxima_actividad)}. ` : "Sin próximo paso. "}
                      {row.ultima_actividad_realizada ? `Última hecha: ${formatDate(row.ultima_actividad_realizada)}.` : "Sin actividad realizada registrada en el historial disponible."}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {[row.tiene_correo ? "Correo" : null, row.tiene_telefono ? "Teléfono" : null].filter(Boolean).join(" y ") || "Ninguno registrado"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
        <Activity searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
