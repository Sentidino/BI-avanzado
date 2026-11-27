import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { SeverityBadge } from "@/components/bi-plus/badges";
import { KpiDelta } from "@/components/dashboard/kpi-card";
import { AskExpert } from "@/components/bi-plus/ask-expert";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getSituation } from "@/lib/bi-plus";
import { OBLIGATION_STATE_LABELS, TERRITORY_LABELS, type ObligationState } from "@/lib/bi-plus-labels";
import type { Reading, Situation } from "@/lib/bi-plus-schema";
import { attempt } from "@/lib/engine";
import { formatDate, formatDateTime, formatEurosExact, formatInteger, formatValue } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Situación de la empresa" };

type Indicator = NonNullable<Situation["indicadores"]>["bloques"][number]["indicadores"][number];

/** La lectura se dice con palabras; el color solo la acompaña. */
const READINGS: Record<Reading, { label: string; tone: string }> = {
  mejora: { label: "Mejora", tone: "border-success/40 text-success" },
  empeora: { label: "Empeora", tone: "border-destructive/40 text-destructive" },
  igual: { label: "Sin cambios", tone: "text-muted-foreground" },
  neutro: { label: "Cambia; no se califica", tone: "text-muted-foreground" },
  no_evaluable: { label: "No evaluable", tone: "text-muted-foreground" },
};

const link = "font-medium text-foreground underline underline-offset-4 hover:no-underline";

function IndicatorCard({ indicator }: { indicator: Indicator }) {
  // Hay cifra pero no con qué compararla: no es lo mismo que no poder calcularla.
  const reading = indicator.lectura === "no_evaluable" && indicator.valor !== null ? { label: "Sin comparación", tone: "text-muted-foreground" } : READINGS[indicator.lectura];
  return (
    <article className="flex min-w-0 flex-col rounded-xl border bg-card p-5 shadow-xs">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-sm font-medium text-muted-foreground">{indicator.nombre}</h3>
        <span className={cn("shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium", reading.tone)}>{reading.label}</span>
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums">{indicator.valor === null ? "No evaluable" : formatValue(indicator.valor, indicator.unidad)}</p>
      <div className="mt-2 min-h-8">
        <KpiDelta
          kpi={{
            id: indicator.id,
            nombre: indicator.nombre,
            unidad: indicator.unidad,
            sentido: indicator.sentido,
            formula: indicator.formula,
            fotoActual: indicator.foto_actual,
            valor: indicator.valor,
            anterior: indicator.anterior,
            variacion: indicator.variacion,
            variacionPct: indicator.variacion_pct,
            serie: [],
          }}
        />
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{indicator.descripcion}</p>
      <details className="mt-3 text-[13px]">
        <summary className="cursor-pointer font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Cómo se calcula</summary>
        <p className="mt-1.5 break-words text-muted-foreground">{indicator.formula}</p>
      </details>
    </article>
  );
}

function Fact({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{value}</dd>
      {note ? <dd className="mt-1 text-[13px] text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

async function Board({ search }: { search: Promise<{ empresa?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const empresa = Number.parseInt(params.empresa ?? "", 10);
  const loaded = await attempt(getSituation(user.tenantId, Number.isInteger(empresa) && empresa >= 0 ? empresa : undefined));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/situacion" />;
  const { empresas, empresa: company, indicadores, fiabilidad, atencion, fiscal, motivo } = loaded.data;
  const review = fiabilidad.revision;
  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      {company === null || indicadores === null ? (
        <Alert>
          <AlertTitle>Todavía no hay cuentas que mostrar</AlertTitle>
          <AlertDescription>{motivo}</AlertDescription>
        </Alert>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <p className="max-w-[70ch] text-[13px] text-muted-foreground">
              <span className="font-medium text-foreground">{company.nombre}.</span> Últimos 12 meses ({formatDate(indicadores.periodo.desde)} a {formatDate(indicadores.periodo.hasta)})
              {indicadores.comparacion_completa && indicadores.periodo_comparacion
                ? ` frente a los 12 anteriores (${formatDate(indicadores.periodo_comparacion.desde)} a ${formatDate(indicadores.periodo_comparacion.hasta)}). «Mejora» y «Empeora» comparan la empresa consigo misma: no hay medias del sector ni umbrales.`
                : `. No se compara con los 12 meses anteriores porque la contabilidad sincronizada ${indicadores.primer_apunte ? `empieza el ${formatDate(indicadores.primer_apunte)}` : "no tiene apuntes"} y no los cubre enteros.`}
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
          {indicadores.bloques.map((block) => (
            <section key={block.id} aria-label={block.titulo} className="grid gap-4">
              <SectionTitle title={block.titulo} />
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {block.indicadores.map((indicator) => (
                  <IndicatorCard key={indicator.id} indicator={indicator} />
                ))}
              </div>
            </section>
          ))}
        </>
      )}

      <AskExpert questions={["¿Cómo está mi empresa, explicado de forma sencilla?", "¿Qué indicador debería preocuparme más y por qué?", "¿Puedo fiarme de estas cifras?", "¿Qué significa el fondo de maniobra y cómo está el mío?"]} />

      <section aria-label="Qué conviene atender" className="grid gap-4">
        <SectionTitle title="Qué conviene atender" lead="Hallazgos de la revisión contable que siguen sin resolver, de esta empresa o comunes a todas." />
        <dl className="grid gap-3 sm:grid-cols-3">
          <Fact label="Hallazgos por resolver" value={formatInteger(atencion.resumen.pendientes)} />
          <Fact label="Fuera de plazo" value={formatInteger(atencion.resumen.vencidos)} />
          <Fact label="Sin responsable" value={formatInteger(atencion.resumen.sin_responsable)} />
        </dl>
        {atencion.principales.length > 0 ? (
          <ol className="grid gap-2">
            {atencion.principales.map((finding) => (
              <li key={finding.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-card px-4 py-3 text-sm">
                <SeverityBadge severity={finding.severidad} />
                <Link href={`/bi-plus/hallazgos/${finding.id}`} className={cn(link, "min-w-0 flex-1")}>
                  {finding.titulo}
                </Link>
                {finding.importe_observado !== null ? <span className="tabular-nums text-muted-foreground">{formatEurosExact(finding.importe_observado)}</span> : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">{review ? "No hay hallazgos por resolver." : "Todavía no se ha hecho ninguna revisión, así que no hay hallazgos."}</p>
        )}
        <p className="text-sm">
          <Link href="/bi-plus/hallazgos" className={link}>
            Ver todos los hallazgos
          </Link>
          {" · "}
          <Link href="/bi-plus/plan" className={link}>
            Plan de mejora
          </Link>
        </p>
      </section>

      <section aria-label="Fiabilidad de los datos" className="grid gap-4">
        <SectionTitle title="Fiabilidad de los datos" lead="De cuándo son las cifras y cuánto se ha comprobado. Un control que no se ha ejecutado no está ni bien ni mal." />
        <dl className="grid gap-3 sm:grid-cols-3">
          <Fact label="Última sincronización con Odoo" value={fiabilidad.ultima_sincronizacion ? formatDateTime(fiabilidad.ultima_sincronizacion) : "Sin sincronizar"} />
          <Fact label="Cuadre con Odoo" value={fiabilidad.cuadre_correcto ? "Cuadra" : "Con diferencias"} note={fiabilidad.cuadre_correcto ? "Los totales coinciden al céntimo." : "Revísalo en Ajustes > Datos antes de fiarte de las cifras."} />
          <Fact
            label="Controles ejecutados"
            value={review ? `${formatInteger(review.cobertura.ejecutados)} de ${formatInteger(review.cobertura.total)}` : "Sin revisión"}
            note={review ? `${formatInteger(review.cobertura.conformes)} conformes, ${formatInteger(review.cobertura.incidencias)} con incidencias y ${formatInteger(review.cobertura.revision)} por revisar. Revisión del ${formatDateTime(review.fecha)}.` : "Lanza una revisión desde el Centro de auditoría."}
          />
        </dl>
        <p className="text-sm">
          <Link href="/bi-plus" className={link}>
            Ir al Centro de auditoría
          </Link>
        </p>
      </section>

      <section aria-label="Situación fiscal" className="grid gap-4">
        <SectionTitle title="Situación fiscal" lead="Qué obligaciones se pueden evaluar hoy. No sustituye a la revisión de una asesoría." />
        <p className="text-sm">
          {fiscal.territorio === null ? "Falta indicar el territorio fiscal: sin él no se evalúa ninguna regla." : `Territorio fiscal: ${TERRITORY_LABELS[fiscal.territorio]}.`}{" "}
          {fiscal.declaraciones_cargadas === 0 ? "Todavía no hay declaraciones cargadas, así que no se concilia lo declarado con la contabilidad." : null}
        </p>
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(Object.keys(OBLIGATION_STATE_LABELS) as ObligationState[])
            .filter((state) => (fiscal.por_estado[state] ?? 0) > 0)
            .map((state) => (
              <Fact key={state} label={OBLIGATION_STATE_LABELS[state]} value={`${formatInteger(fiscal.por_estado[state] ?? 0)} de ${formatInteger(fiscal.obligaciones)}`} note="obligaciones" />
            ))}
        </dl>
        <h3 className="text-sm font-semibold">Conciliaciones con lo declarado</h3>
        <dl className="grid gap-3 sm:grid-cols-3">
          <Fact label="Conformes" value={`${formatInteger(fiscal.conciliaciones_resumen.conformes)} de ${formatInteger(fiscal.conciliaciones.length)}`} note="controles fiscales de la última revisión" />
          <Fact label="Con hallazgos abiertos" value={formatInteger(fiscal.conciliaciones_resumen.con_hallazgos)} note="diferencias pendientes de revisar" />
          <Fact label="Sin poder concluir" value={formatInteger(fiscal.conciliaciones_resumen.sin_concluir)} note="un control sin probar no es un control aprobado" />
        </dl>
        {fiscal.conciliaciones.some((control) => control.hallazgos_abiertos > 0) ? (
          <ul className="grid gap-2">
            {fiscal.conciliaciones
              .filter((control) => control.hallazgos_abiertos > 0)
              .map((control) => (
                <li key={control.regla} className="rounded-xl border bg-card p-4 text-sm">
                  <Link href={`/bi-plus/hallazgos?regla=${control.regla}`} className={link}>
                    {control.regla}
                    {control.nombre ? `: ${control.nombre}` : ""}
                  </Link>
                  <span className="ml-2 text-muted-foreground">
                    {formatInteger(control.hallazgos_abiertos)} {control.hallazgos_abiertos === 1 ? "hallazgo abierto" : "hallazgos abiertos"} por {formatEurosExact(control.importe_abierto)}
                  </span>
                </li>
              ))}
          </ul>
        ) : null}

        <h3 className="text-sm font-semibold">Deuda tributaria de {fiscal.deuda.ejercicios.join(" y ")}</h3>
        <p className="text-sm">
          {fiscal.deuda.periodos === 0
            ? "No hay declaraciones cargadas de estos ejercicios, así que no se conoce ninguna deuda."
            : `${formatInteger(fiscal.deuda.con_saldo)} de ${formatInteger(fiscal.deuda.periodos)} declaraciones tienen saldo sin pagar, por ${formatEurosExact(fiscal.deuda.saldo_pendiente)}.`}{" "}
          {fiscal.deuda.sin_declarado > 0 ? `En ${formatInteger(fiscal.deuda.sin_declarado)} no se sabe lo declarado a ingresar: no cuentan como cero.` : null} La aplicación no afirma que una deuda esté vencida: no hay fechas límite verificadas.
        </p>

        <h3 className="text-sm font-semibold">Documentación pendiente del ejercicio {fiscal.ejercicio}</h3>
        {fiscal.documentacion_pendiente.length === 0 ? (
          <p className="text-sm text-muted-foreground">No falta nada para poder concluir.</p>
        ) : (
          <ul className="grid gap-1.5 text-sm">
            {fiscal.documentacion_pendiente.map((item) => (
              <li key={item.id}>
                {item.texto}{" "}
                <Link href={item.enlace} className={link}>
                  Resolverlo
                </Link>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm">
          <Link href="/bi-plus/fiscalidad" className={link}>
            Ver la fiscalidad
          </Link>
        </p>
      </section>
    </div>
  );
}

export default function SituationPage({ searchParams }: { searchParams: Promise<{ empresa?: string }> }) {
  return (
    <div className="grid gap-8">
      <PageHeader title="Situación de la empresa" lead="Cómo van las cuentas, de qué fiarse y qué conviene atender. Todas las cifras salen de la contabilidad sincronizada desde Odoo." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Board search={searchParams} />
      </Suspense>
    </div>
  );
}
