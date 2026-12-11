"use client";

import { useActionState } from "react";

import { explainAnalysis, type AnalysisState } from "@/app/(app)/analisis-financiero/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { shown, type Tipo } from "@/lib/af2-explanation";
import type { StoredExplanation } from "@/lib/af2";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND_LABELS: Record<Tipo, string> = {
  observado: "Dato real",
  estimado: "Previsión",
  declarado: "Dato registrado a mano",
  hipotesis: "Hipótesis",
};

function Body({ explanation, evidences }: { explanation: StoredExplanation; evidences: Record<string, string> }) {
  const answer = shown(explanation, "answer")[0];
  const facts = shown(explanation, "fact");
  const hypotheses = shown(explanation, "hypothesis");
  const actions = shown(explanation, "action");
  const limits = shown(explanation, "limit");
  const chart = explanation.grafica ? shown(explanation, "chart")[0] : undefined;
  const next = shown(explanation, "follow_up")[0];
  const list = "grid gap-2 pl-5 text-[15px] leading-relaxed [&>li]:pl-1";
  return (
    <div className="grid min-w-0 gap-5 [&>*]:min-w-0">
      <p className="text-[13px] text-muted-foreground">
        {explanation.fuente === "ia" ? "Redactada con IA y verificada cifra a cifra" : "Texto de plantilla, sin IA"} · {formatDateTime(explanation.creado)}
      </p>
      {explanation.aviso ? (
        <Alert>
          <AlertTitle>Cómo se ha verificado</AlertTitle>
          <AlertDescription>{explanation.aviso}</AlertDescription>
        </Alert>
      ) : null}
      {answer ? <p className="text-lg leading-snug font-medium tracking-tight">{answer.texto}</p> : null}
      {facts.length ? (
        <section aria-labelledby="explicacion-hechos" className="grid gap-2">
          <h3 id="explicacion-hechos" className="text-sm font-semibold">
            Qué dicen los datos
          </h3>
          <ul className={list}>
            {facts.map((item) => (
              <li key={item.texto}>
                {item.texto}{" "}
                <span className="text-[13px] text-muted-foreground">
                  ({KIND_LABELS[item.tipo]}
                  {item.evidence_ids.length ? `; fuentes: ${item.evidence_ids.map((ref) => evidences[ref] ?? ref).join("; ")}` : ""})
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {hypotheses.length ? (
        <section aria-labelledby="explicacion-hipotesis" className="grid gap-2">
          <h3 id="explicacion-hipotesis" className="text-sm font-semibold">
            Hipótesis a comprobar
          </h3>
          <ul className={list}>
            {hypotheses.map((item) => (
              <li key={item.texto}>{item.texto}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {actions.length ? (
        <section aria-labelledby="explicacion-acciones" className="grid gap-2">
          <h3 id="explicacion-acciones" className="text-sm font-semibold">
            Acciones propuestas
          </h3>
          <ul className={list}>
            {actions.map((item) => (
              <li key={item.texto}>
                {item.texto}{" "}
                <span className="text-[13px] text-muted-foreground">{item.fact_ids.length ? "(impacto medido)" : "(impacto pendiente de simular)"}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {limits.length ? (
        <section aria-labelledby="explicacion-limites" className="grid gap-2">
          <h3 id="explicacion-limites" className="text-sm font-semibold">
            Lo que no se puede afirmar
          </h3>
          <ul className={list}>
            {limits.map((item) => (
              <li key={item.texto}>{item.texto}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {chart ? <p className="text-[15px]"><strong className="font-semibold">En la gráfica:</strong> {chart.texto}</p> : null}
      {next ? <p className="text-[15px] text-muted-foreground">Siguiente pregunta: {next.texto}</p> : null}
    </div>
  );
}

/**
 * Explicación del análisis: lo que dice Claude, con cada cifra resuelta por el motor. Se guarda por
 * ejecución; recargar la pantalla la enseña sin volver a llamar a la IA.
 */
export function ExplanationPanel({
  runId,
  explanation,
  evidences,
  headingId,
}: {
  runId: string;
  explanation: StoredExplanation | null;
  evidences: Record<string, string>;
  headingId: string;
}) {
  const [state, action, pending] = useActionState<AnalysisState, FormData>(explainAnalysis, null);
  return (
    <section aria-labelledby={headingId} className="grid min-w-0 gap-5 rounded-xl border bg-card p-5 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-[62ch]">
          <h2 id={headingId} className="text-base font-semibold tracking-tight">
            Explicación
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Claude redacta; las cifras salen del cálculo del motor y cada frase se comprueba antes de enseñarla.
          </p>
        </div>
        <form action={action} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="ejecucion" value={runId} />
          <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
            {state?.message ?? ""}
          </span>
          <Button type="submit" size="sm" variant={explanation ? "outline" : "default"} disabled={pending}>
            {pending ? "Explicando…" : explanation ? "Volver a explicar" : "Explicar con IA"}
          </Button>
        </form>
      </header>
      {explanation ? (
        <Body explanation={explanation} evidences={evidences} />
      ) : (
        <p className="text-sm text-muted-foreground">Todavía no hay explicación para estos datos. Al pedirla, Claude redacta y el servidor comprueba cada cifra antes de guardarla.</p>
      )}
    </section>
  );
}
