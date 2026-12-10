import Link from "next/link";

import { KeyFacts, PackageChartCard, StatusBadge } from "@/components/af2/package-view";
import { PinnedAnalysisControls } from "@/components/af2/pin-controls";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type { Af2Pin } from "@/lib/af2";
import { ANALYSES, isAnalysis, mainChart } from "@/lib/af2-package";
import { formatDate, formatDateTime } from "@/lib/format";

/**
 * Tarjeta de un análisis fijado. Enseña la última ejecución válida de su definición: la empresa
 * quedó fijada al guardarla y no cambia con el selector de la cabecera. Aquí no interviene la IA.
 */
export function PinnedAnalysis({ pin }: { pin: Af2Pin }) {
  const pkg = pin.resultado;
  const chart = pkg ? mainChart(pkg) : undefined;
  const href = isAnalysis(pin.plantilla) ? ANALYSES[pin.plantilla].href : null;
  const headingId = `analisis-${pin.id}`;
  const moving = pin.definicion.cutoff.mode === "latest_valid_cutoff";
  return (
    <article aria-labelledby={headingId} className="relative grid min-w-0 gap-4 rounded-xl border bg-card/40 p-4 sm:p-5 [&>*]:min-w-0">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-[70ch]">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={headingId} className="text-base font-semibold tracking-tight">
              {pin.titulo}
            </h3>
            {pkg ? <StatusBadge status={pkg.estado} /> : null}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{pin.pregunta}</p>
          {pkg ? (
            <p className="mt-1 text-[13px] text-muted-foreground">
              {pkg.perimetro.empresa} · Corte del {formatDate(pkg.corte)} ({moving ? "el último disponible al actualizar" : "fijo"}) · Actualizado el {formatDateTime(pkg.creado)}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {pkg && href ? (
            <Link href={`${href}?ejecucion=${pkg.run_id}`} className="press inline-flex h-8 items-center rounded-md border px-3 text-[13px] font-medium outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50">
              Abrir análisis<span className="sr-only">: {pin.titulo}</span>
            </Link>
          ) : null}
          <PinnedAnalysisControls id={pin.id} title={pin.titulo} />
        </div>
      </header>
      {pkg ? (
        <>
          <KeyFacts pkg={pkg} compact />
          {chart ? <PackageChartCard pkg={pkg} chart={chart} /> : null}
          {pkg.limitaciones.length ? (
            <ul aria-label="Qué falta para completar el análisis" className="grid list-disc gap-1 pl-5 text-[13px] text-muted-foreground">
              {pkg.limitaciones.map((limit) => (
                <li key={`${limit.codigo}-${limit.detalle ?? ""}`}>{limit.mensaje}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <Alert>
          <AlertTitle>Todavía no se ha podido calcular</AlertTitle>
          <AlertDescription>{pin.error ?? "Pulsa «Actualizar» para calcularlo con los datos de ahora."}</AlertDescription>
        </Alert>
      )}
    </article>
  );
}
