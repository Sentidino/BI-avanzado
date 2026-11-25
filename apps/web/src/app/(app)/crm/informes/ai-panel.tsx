"use client";

import { Sparkles } from "lucide-react";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { SavedReportAi } from "@/lib/crm-report-ai";
import { REPORT_FOOTER } from "@/lib/crm-report-check";
import type { ChangesParams, ReportId } from "@/lib/crm-reports";
import { formatDate, formatDateTime } from "@/lib/format";

import { analyzeReportAction } from "./actions";

function Refs({ refs, labels }: { refs: string[]; labels: Record<string, string> }) {
  return <span className="text-xs text-muted-foreground"> ({refs.map((ref) => labels[ref] ?? ref).join(" · ")})</span>;
}

/** Comentario de Claude sobre el informe. Solo se pide al pulsar el botón y se guarda. */
export function AiPanel({
  informe,
  params,
  initial,
  corte,
  refLabels,
  people,
  disabled,
}: {
  informe: ReportId;
  params: ChangesParams | null;
  initial: SavedReportAi | null;
  corte: string;
  refLabels: Record<string, string>;
  people: Record<number, string>;
  disabled?: string;
}) {
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      setError(null);
      const result = await analyzeReportAction(informe, params);
      if (result.ok) setSaved(result.saved);
      else setError(result.message);
    });
  const value = saved?.value;
  return (
    <section aria-labelledby="lectura" className="grid gap-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-0.5">
          <h2 id="lectura" className="text-base font-semibold tracking-tight">
            Lectura de Claude
          </h2>
          <p className="text-xs text-muted-foreground">
            {disabled ??
              (saved
                ? `Preparada el ${formatDateTime(saved.creado)}${saved.autor ? ` por ${saved.autor}` : ""}, con datos a ${formatDate(saved.corte)}.${saved.corte < corte ? " Los datos han cambiado desde entonces: conviene volver a pedirla." : ""}`
                : "Claude comenta las tablas solo cuando lo pides. Las cifras son las del informe.")}
          </p>
        </div>
        {disabled ? null : (
          <Button type="button" size="sm" onClick={run} disabled={pending} variant={saved ? "outline" : "default"}>
            <Sparkles aria-hidden />
            {pending ? "Preparando…" : saved ? "Volver a pedir" : "Pedir lectura a Claude"}
          </Button>
        )}
      </div>
      <p role="status" aria-live="polite" className="text-sm empty:hidden">
        {pending ? "Claude está leyendo el informe…" : error}
      </p>
      {value ? (
        <div className="grid gap-4 text-sm">
          <p className="text-base leading-relaxed">{value.resumen}</p>
          {value.destacados.length ? (
            <div className="grid gap-1.5">
              <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Lo que cambia una decisión</h3>
              <ul className="list-disc space-y-1 pl-5">
                {value.destacados.map((item) => (
                  <li key={item.texto}>
                    {item.texto}
                    <Refs refs={item.evidencias} labels={refLabels} />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {value.decision ? (
            <p className="rounded-md border-l-2 border-primary/60 bg-muted/40 px-3 py-2">
              <span className="font-medium">Decisión propuesta: </span>
              {value.decision}
            </p>
          ) : null}
          {value.acciones.length ? (
            <div className="grid gap-1.5">
              <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Acciones sugeridas</h3>
              <ol className="grid gap-2">
                {value.acciones.map((action) => (
                  <li key={action.accion} className="grid gap-0.5 rounded-md border p-3">
                    <span className="font-medium">{action.accion}</span>
                    <span className="text-muted-foreground">
                      {action.responsable_id !== null ? (people[action.responsable_id] ?? `Comercial n.º ${action.responsable_id}`) : "Dirección"}
                      {action.fecha_propuesta ? ` · propuesta para el ${formatDate(action.fecha_propuesta)}` : ""}
                    </span>
                    <span>
                      Resultado buscado: {action.resultado_buscado}
                      <Refs refs={action.evidencias} labels={refLabels} />
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
          {value.limitaciones.length ? (
            <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              {value.limitaciones.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          <p className="border-t pt-3 text-xs text-muted-foreground">{REPORT_FOOTER}</p>
        </div>
      ) : null}
    </section>
  );
}
