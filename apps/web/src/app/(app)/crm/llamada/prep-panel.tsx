"use client";

import { Sparkles } from "lucide-react";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { PREP_FOOTER, RESULT_LABELS } from "@/lib/crm-call-check";
import type { SavedPrep } from "@/lib/crm-call-prep";
import { formatDate, formatDateTime } from "@/lib/format";

import { prepareCallAction } from "./actions";

function Block({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-1.5">
      <h3 id={id} className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      <div className="grid gap-2 text-sm">{children}</div>
    </section>
  );
}

const Quote = ({ children }: { children: React.ReactNode }) => <p className="rounded-md border-l-2 border-primary/60 bg-muted/40 px-3 py-2">«{children}»</p>;

/** Guion de la llamada en el orden del documento: Objetivo, Antes de marcar, Para abrir, Preguntas,
 * Objeciones posibles, Siguiente paso y Riesgos. Claude solo se llama al pulsar el botón. */
export function PrepPanel({ oportunidad, initial, corte, refLabels }: { oportunidad: number; initial: SavedPrep | null; corte: string; refLabels: Record<string, string> }) {
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      setError(null);
      const result = await prepareCallAction(oportunidad);
      if (result.ok) setSaved(result.saved);
      else setError(result.message);
    });
  const prep = saved?.prep;
  return (
    <section aria-labelledby="guion" className="grid gap-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-0.5">
          <h2 id="guion" className="text-base font-semibold tracking-tight">
            Guion de la llamada
          </h2>
          <p className="text-xs text-muted-foreground">
            {saved
              ? `Preparado el ${formatDateTime(saved.creado)}${saved.autor ? ` por ${saved.autor}` : ""}, con datos a ${formatDate(saved.corte)}.${saved.corte < corte ? " Los datos han cambiado desde entonces: conviene volver a prepararlo." : ""}`
              : "Claude prepara el guion solo cuando lo pides. Tarda unos segundos."}
          </p>
        </div>
        <Button type="button" size="sm" onClick={run} disabled={pending} variant={saved ? "outline" : "default"}>
          <Sparkles aria-hidden />
          {pending ? "Preparando…" : saved ? "Volver a preparar" : "Preparar con Claude"}
        </Button>
      </div>
      <p role="status" aria-live="polite" className="text-sm empty:hidden">
        {pending ? "Claude está preparando la llamada con la ficha de la oportunidad…" : error}
      </p>
      {prep ? (
        <div className="grid gap-5">
          <Block id="g-objetivo" title="Objetivo">
            <p>
              <span className="mr-2 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{RESULT_LABELS[prep.resultado_principal]}</span>
              {prep.objetivo}
            </p>
            <p className="text-muted-foreground">{prep.lectura_de_claude}</p>
          </Block>
          {prep.antes_de_marcar.length || prep.canal_previo ? (
            <Block id="g-antes" title="Antes de marcar">
              {prep.antes_de_marcar.length ? (
                <ul className="list-disc space-y-1 pl-5">
                  {prep.antes_de_marcar.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {prep.canal_previo ? (
                <div className="grid gap-1">
                  <p className="text-xs font-medium text-muted-foreground">No consta teléfono. Correo previo sugerido:</p>
                  <Quote>{prep.canal_previo}</Quote>
                </div>
              ) : null}
            </Block>
          ) : null}
          <Block id="g-abrir" title="Para abrir">
            <Quote>{prep.apertura_literal}</Quote>
          </Block>
          <Block id="g-preguntas" title="Preguntas">
            <ol className="grid gap-2">
              {prep.preguntas.map((item, index) => (
                <li key={item.pregunta} className="grid gap-0.5 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-3">
                  <span className="text-xs font-medium text-muted-foreground">
                    {index + 1}. {item.momento}
                  </span>
                  <span>«{item.pregunta}»</span>
                </li>
              ))}
            </ol>
          </Block>
          {prep.objeciones_posibles.length ? (
            <Block id="g-objeciones" title="Objeciones posibles">
              <dl className="grid gap-2">
                {prep.objeciones_posibles.map((item) => (
                  <div key={item.si_dice} className="grid gap-0.5">
                    <dt className="font-medium">Si el cliente dice: «{item.si_dice}»</dt>
                    <dd className="text-muted-foreground">«{item.respuesta}»</dd>
                  </div>
                ))}
              </dl>
            </Block>
          ) : null}
          <Block id="g-siguiente" title="Siguiente paso">
            <Quote>{prep.cierre_literal}</Quote>
            <p>
              <span className="font-medium">Propuesta: </span>
              {prep.siguiente_paso.propuesta}
              {prep.siguiente_paso.fecha_propuesta ? ` Fecha propuesta, a confirmar: ${formatDate(prep.siguiente_paso.fecha_propuesta)}.` : ""}
            </p>
            <p>
              <span className="font-medium">Si aún no puede avanzar: </span>
              {prep.alternativa_sin_avance}
            </p>
            <div className="grid gap-1">
              <p className="font-medium">Después, registra en Odoo:</p>
              <ul className="list-disc space-y-1 pl-5">
                {prep.registrar_despues.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              {prep.revisar_forecast ? <p className="text-muted-foreground">Para la previsión: {prep.revisar_forecast}</p> : null}
            </div>
          </Block>
          {prep.riesgos.length ? (
            <Block id="g-riesgos" title="Riesgos">
              <ul className="grid gap-2">
                {prep.riesgos.map((item) => (
                  <li key={item.senal} className="grid gap-0.5 rounded-md border p-3">
                    <span>
                      <span className="font-medium">Señal: </span>
                      {item.senal}
                    </span>
                    <span className="text-muted-foreground">{item.interpretacion}</span>
                    <span>
                      <span className="font-medium">Pregunta: </span>«{item.pregunta}»
                    </span>
                  </li>
                ))}
              </ul>
            </Block>
          ) : null}
          {prep.limitaciones.length || prep.evidencias.length ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">Evidencias y limitaciones</summary>
              <div className="mt-2 grid gap-2">
                {prep.evidencias.length ? (
                  <p>
                    <span className="font-medium">Se apoya en: </span>
                    {prep.evidencias.map((ref) => refLabels[ref] ?? ref).join(" · ")}
                  </p>
                ) : null}
                {prep.limitaciones.length ? (
                  <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                    {prep.limitaciones.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </details>
          ) : null}
          <p className="border-t pt-3 text-xs text-muted-foreground">{PREP_FOOTER}</p>
        </div>
      ) : null}
    </section>
  );
}
