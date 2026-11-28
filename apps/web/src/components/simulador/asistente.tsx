"use client";

import { ArrowLeft, ArrowRight, Check, CircleHelp, Database, FlaskConical, LoaderCircle, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";

import { fillFromOdooAction, previewPlanAction, saveContentAction } from "@/app/(app)/simulador/[id]/asistente/actions";
import { SimulationBadge } from "@/components/simulador/simulation-badge";
import { Button } from "@/components/ui/button";
import { formatEuros, formatMonth } from "@/lib/format";
import {
  blankPlan,
  nameless,
  planMonths,
  resetStepToOdoo,
  STEPS,
  stepOf,
  summarySentences,
  toPlanJson,
  type Coherence,
  type Origin,
  type PlanContent,
  type PlanContentResponse,
  type PlanSummary,
  type Preview,
  type Reference,
  type StepId,
} from "@/lib/simulador-wizard";
import { cn } from "@/lib/utils";

import { OriginLegend } from "./wizard-fields";
import { StepBody } from "./wizard-steps";

type Props = {
  planId: number;
  planName: string;
  period: Pick<PlanContent, "anio" | "mes_inicio" | "horizonte">;
  periodText: string;
  companyName: string | null;
  fromOdoo: boolean;
  initial: PlanContentResponse;
  reference: Reference | null;
  /** Solo el dueño, con la capacidad, y mientras no sea un presupuesto aprobado. */
  canEdit: boolean;
  initialStep: number;
};

type SaveState = "guardado" | "guardando" | "error";
const SUMMARY = 8;

function Strip({ preview, pending, note }: { preview: Preview | null; pending: boolean; note: string | null }) {
  const ind = preview?.simulacion.indicadores;
  const announce = ind ? `Ventas ${formatEuros(ind.ventas_total)}. Resultado ${formatEuros(ind.resultado_total)}. Caja mínima ${formatEuros(ind.caja_minima.importe)}.` : "";
  const cells: { label: string; value: string; alert?: boolean }[] = ind
    ? [
        { label: "Ventas", value: formatEuros(ind.ventas_total) },
        { label: "Resultado del periodo", value: formatEuros(ind.resultado_total), alert: Number(ind.resultado_total) < 0 },
        { label: ind.meses_en_deficit.length > 0 ? `Caja mínima (sin caja desde ${formatMonth(ind.meses_en_deficit[0] as string)})` : "Caja mínima", value: formatEuros(ind.caja_minima.importe), alert: ind.meses_en_deficit.length > 0 },
      ]
    : [];
  return (
    <section aria-label="Efecto en tu plan" className="sticky top-0 z-10 -mx-1 rounded-xl border bg-card/95 px-4 py-3 shadow-sm backdrop-blur">
      <div role="status" aria-live="polite" className="sr-only">
        {announce}
      </div>
      {cells.length > 0 ? (
        <dl className={cn("grid grid-cols-3 gap-3 transition-opacity duration-200", pending && "opacity-55")}>
          {cells.map((cell) => (
            <div key={cell.label} className="min-w-0">
              <dt className="truncate text-[12px] text-muted-foreground">{cell.label}</dt>
              <dd className={cn("text-base font-semibold tracking-[-0.01em] tabular-nums sm:text-lg", cell.alert && "text-status-critical")}>{cell.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{note ?? "Rellena un paso y aquí verás al momento qué pasa con tus ventas, tu resultado y tu caja."}</p>
      )}
      {cells.length > 0 && note ? <p className="mt-1 text-xs text-muted-foreground">{note}</p> : null}
    </section>
  );
}

function Issues({ coherence, step }: { coherence: Coherence | null; step: number }) {
  const issues = coherence?.avisos.filter((a) => a.paso === step) ?? [];
  if (issues.length === 0) return null;
  return (
    <ul aria-label="Avisos de este paso" className="grid gap-2">
      {issues.map((issue) => (
        <li key={`${issue.codigo}-${issue.texto}`} className="flex items-start gap-2 rounded-lg border border-status-warning/40 bg-status-warning/5 px-3 py-2 text-sm">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-status-warning" />
          <span>
            {issue.tipo === "falta" ? <strong>Falta algo: </strong> : null}
            {issue.texto}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Asistente({ planId, planName, period, periodText, companyName, fromOdoo, initial, reference, canEdit, initialStep }: Props) {
  const [plan, setPlan] = useState<PlanContent | null>(initial.contenido);
  const [origins, setOrigins] = useState<Record<string, Origin>>(initial.origenes);
  const [done, setDone] = useState<number[]>(initial.pasos);
  const [summary, setSummary] = useState<PlanSummary | undefined>(initial.resumen);
  const [step, setStep] = useState<number>(initialStep);
  const [save, setSave] = useState<SaveState>("guardado");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewNote, setPreviewNote] = useState<string | null>(null);
  const [odooNotes, setOdooNotes] = useState<string[]>(initial.avisos_de_odoo ?? []);
  const [replace, setReplace] = useState(false);
  const [fillError, setFillError] = useState<string | null>(null);
  const [filling, startFilling] = useTransition();
  const [pending, startPreview] = useTransition();
  const revision = useRef(initial.revision);
  const dirty = useRef(false);
  const inFlight = useRef(false);
  const previewRequest = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const months = useMemo(() => planMonths(period), [period]);

  const edit = useCallback((producer: (plan: PlanContent) => PlanContent, key?: string) => {
    dirty.current = true;
    setPlan((current) => (current ? producer(current) : current));
    if (key) setOrigins((current) => ({ ...current, [key]: "usuario" }));
  }, []);

  // El borrador se guarda solo, poco después de dejar de teclear.
  useEffect(() => {
    if (!dirty.current || !plan || !canEdit) return;
    let cancelled = false;
    setSave("guardando");
    const run = async () => {
      if (cancelled) return;
      if (inFlight.current) return void setTimeout(run, 300);
      inFlight.current = true;
      const response = await saveContentAction({ id: planId, revision: revision.current, plan: toPlanJson(plan), origenes: origins, pasos: done });
      inFlight.current = false;
      if (response.ok) {
        revision.current = response.data.revision;
        setSummary(response.data.resumen);
        setSaveError(null);
        if (!cancelled) setSave("guardado");
      } else {
        setSaveError(response.error);
        setSave("error");
      }
    };
    const timer = setTimeout(run, 900);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [plan, origins, done, planId, canEdit]);

  // La franja y los avisos se recalculan en el motor al dejar de teclear.
  const missingName = useMemo(() => (plan ? nameless(plan) : null), [plan]);
  useEffect(() => {
    if (!plan || missingName) return;
    const id = ++previewRequest.current;
    const timer = setTimeout(() => {
      startPreview(async () => {
        const response = await previewPlanAction({ plan: toPlanJson(plan), referencia: reference ? toPlanJson(reference.plan) : null });
        if (id !== previewRequest.current) return;
        if (response.ok) {
          setPreview(response.data);
          setPreviewNote(null);
        } else {
          setPreviewNote(response.error);
        }
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [plan, reference, missingName]);

  useEffect(() => {
    if (save === "guardado" || !canEdit) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [save, canEdit]);

  const go = (next: number) => {
    setStep(next);
    window.history.replaceState(null, "", `?paso=${next}`);
    requestAnimationFrame(() => heading.current?.focus());
  };
  const advance = () => {
    if (step <= 7 && !done.includes(step)) {
      dirty.current = true;
      setDone((current) => [...current, step].sort());
    }
    go(Math.min(step + 1, SUMMARY));
  };

  const fillFromOdoo = () =>
    startFilling(async () => {
      setFillError(null);
      const response = await fillFromOdooAction({ id: planId, revision: revision.current, reemplazar: plan !== null });
      if (!response.ok) return setFillError(response.error);
      revision.current = response.data.revision;
      dirty.current = false;
      setPlan(response.data.contenido);
      setOrigins(response.data.origenes);
      setDone(response.data.pasos);
      setSummary(response.data.resumen);
      setOdooNotes(response.data.avisos_de_odoo ?? []);
      setReplace(false);
      setSave("guardado");
    });
  const touch = useCallback((keys: string[]) => {
    dirty.current = true;
    setOrigins((current) => ({ ...current, ...Object.fromEntries(keys.map((key) => [key, "usuario" as const])) }));
  }, []);
  const startBlank = () => {
    dirty.current = true;
    setPlan(blankPlan(period));
    setOrigins({});
  };
  const knowNothing = () => {
    if (!plan || !reference) return;
    const next = resetStepToOdoo(step as StepId, plan, origins, reference);
    dirty.current = true;
    setPlan(next.plan);
    setOrigins(next.origenes);
  };

  const info = stepOf(step);
  const coherence = preview?.coherencia ?? initial.coherencia;
  const stepsWithIssues = coherence?.por_paso ?? {};

  return (
    // El margen inferior deja subir los botones del final por encima del botón flotante «Preguntar».
    <div className="grid gap-5 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {planName} · {periodText}
          {companyName ? ` · ${companyName}` : ""}
        </p>
        <div className="flex items-center gap-3">
          <span aria-live="polite" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            {save === "guardando" ? <LoaderCircle aria-hidden className="size-3.5 animate-spin" /> : save === "error" ? <TriangleAlert aria-hidden className="size-3.5 text-destructive" /> : <Check aria-hidden className="size-3.5" />}
            {save === "guardando" ? "Guardando el borrador…" : save === "error" ? "No guardado" : "Borrador guardado"}
          </span>
          <SimulationBadge />
        </div>
      </div>

      <nav aria-label="Pasos del asistente">
        <ol className="flex flex-wrap gap-1.5">
          {[...STEPS, { id: SUMMARY as number, title: "Resumen" }].map((item) => {
            const finished = item.id <= 7 && done.includes(item.id);
            const flagged = (stepsWithIssues[String(item.id)] ?? 0) > 0;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => go(item.id)}
                  aria-current={step === item.id ? "step" : undefined}
                  className={cn("inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50", step === item.id && "border-primary bg-primary/10 text-primary")}
                >
                  <span aria-hidden className={cn("grid size-5 place-items-center rounded-full text-[11px]", finished ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                    {finished ? <Check className="size-3" /> : item.id === SUMMARY ? "★" : item.id}
                  </span>
                  {item.title}
                  {flagged ? <span className="sr-only"> (con avisos)</span> : null}
                  {flagged ? <span aria-hidden className="size-1.5 rounded-full bg-status-warning" /> : null}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      {plan ? <Strip preview={preview} pending={pending} note={missingName ?? previewNote} /> : null}

      {saveError ? (
        <p role="alert" className="flex flex-wrap items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            No se ha guardado todavía: {saveError}
            {saveError.includes("Vuelve a abrirlo") ? (
              <>
                {" "}
                <Link href={`/simulador/${planId}/asistente?paso=${step}`} className="underline" prefetch={false} onClick={() => window.location.reload()}>
                  Recargar
                </Link>
              </>
            ) : null}
          </span>
        </p>
      ) : null}

      {!canEdit ? <p className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">Estás viendo este plan en solo lectura: no se puede cambiar.</p> : null}

      <OriginLegend />

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (step < SUMMARY) advance();
        }}
        className="grid gap-5"
        noValidate
      >
        <fieldset disabled={!canEdit} className="m-0 grid min-w-0 gap-5 border-0 p-0">
          {step === SUMMARY ? (
            <SummaryStep preview={preview} horizon={period.horizonte} coherence={coherence} planId={planId} />
          ) : info ? (
            <>
              <header className="grid gap-2">
                <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-[-0.02em] outline-none sm:text-2xl">
                  <span className="text-muted-foreground">Paso {info.id} de 7 · </span>
                  {info.question}
                </h2>
                <p className="max-w-[68ch] text-sm text-muted-foreground">{info.why}</p>
                <p className="max-w-[68ch] text-sm">
                  <span className="font-medium">Ejemplo: </span>
                  {info.example}
                </p>
                {step >= 2 ? (
                  <details className="max-w-[68ch] rounded-lg border px-3 py-2 text-sm">
                    <summary className="flex cursor-pointer list-none items-center gap-2 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
                      <CircleHelp aria-hidden className="size-4 text-muted-foreground" />
                      No lo sé
                    </summary>
                    <p className="mt-2 text-muted-foreground">{info.unknown}</p>
                    {reference && plan && canEdit ? (
                      <Button type="button" variant="outline" size="sm" className="mt-3" onClick={knowNothing}>
                        <Database aria-hidden />
                        {step === 6 ? "Dejarlo vacío" : "Usar lo que dice Odoo en este paso"}
                      </Button>
                    ) : null}
                  </details>
                ) : null}
              </header>

              {step === 1 ? (
                <StepOne plan={plan} fromOdoo={fromOdoo} companyName={companyName} periodText={periodText} replace={replace} setReplace={setReplace} onFill={fillFromOdoo} onBlank={startBlank} filling={filling} error={fillError} notes={odooNotes} canEdit={canEdit} />
              ) : plan ? (
                <>
                  <Issues coherence={coherence} step={step} />
                  <StepBody key={step} step={step as StepId} plan={plan} months={months} origins={origins} edit={edit} touch={touch} canEdit={canEdit} reference={reference} summary={summary} />
                </>
              ) : (
                <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Empieza por el paso 1: elige de dónde parte tu plan.</p>
              )}
            </>
          ) : null}
        </fieldset>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <Button type="button" variant="outline" onClick={() => go(Math.max(step - 1, 1))} disabled={step === 1}>
            <ArrowLeft aria-hidden />
            Anterior
          </Button>
          {step < SUMMARY ? (
            <Button type="submit" disabled={!plan && step > 1}>
              {step === 7 ? "Ver el resumen" : "Siguiente"}
              <ArrowRight aria-hidden />
            </Button>
          ) : null}
        </div>
      </form>
    </div>
  );
}

function StepOne({ plan, fromOdoo, companyName, periodText, replace, setReplace, onFill, onBlank, filling, error, notes, canEdit }: { plan: PlanContent | null; fromOdoo: boolean; companyName: string | null; periodText: string; replace: boolean; setReplace: (value: boolean) => void; onFill: () => void; onBlank: () => void; filling: boolean; error: string | null; notes: string[]; canEdit: boolean }) {
  return (
    <div className="grid gap-4">
      <dl className="grid gap-2 rounded-xl border bg-card p-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Empresa</dt>
          <dd className="font-medium">{companyName ?? "Sin empresa de Odoo (plan desde cero)"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Periodo</dt>
          <dd className="font-medium">{periodText}</dd>
        </div>
      </dl>
      <p className="text-sm text-muted-foreground">El periodo y el nombre se cambian en los datos del plan.</p>
      {canEdit ? (
        <div className="grid gap-3 rounded-xl border bg-card p-4">
          {fromOdoo ? (
            <>
              <p className="text-sm">
                <strong>Lo más rápido:</strong> rellena el plan con lo que ha hecho tu empresa en los últimos 12 meses. Después corriges lo que haya cambiado.
              </p>
              {plan ? (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} className="mt-1" />
                  Quiero reemplazar lo que ya he rellenado por los datos de Odoo.
                </label>
              ) : null}
              <Button type="button" onClick={onFill} disabled={filling || (plan !== null && !replace)} className="w-fit">
                {filling ? <LoaderCircle aria-hidden className="animate-spin" /> : <Database aria-hidden />}
                Rellenar con mis datos de Odoo
              </Button>
              {error ? (
                <p role="alert" className="text-[13px] text-destructive">
                  {error}
                </p>
              ) : null}
            </>
          ) : null}
          {!plan ? (
            <Button type="button" variant="outline" onClick={onBlank} className="w-fit">
              Empezar desde cero
            </Button>
          ) : null}
        </div>
      ) : null}
      {notes.length > 0 ? (
        <ul aria-label="Avisos sobre los datos de Odoo" className="grid list-disc gap-1.5 pl-5 text-[13px] text-muted-foreground">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SummaryStep({ preview, horizon, coherence, planId }: { preview: Preview | null; horizon: number; coherence: Coherence | null; planId: number }) {
  if (!preview) return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Todavía no hay nada que resumir: rellena al menos las ventas.</p>;
  const sentences = summarySentences(preview.simulacion, horizon);
  const ind = preview.simulacion.indicadores;
  return (
    <div className="grid gap-5">
      <header className="grid gap-1">
        <h2 tabIndex={-1} className="text-xl font-semibold tracking-[-0.02em] outline-none sm:text-2xl">
          Resumen de tu plan
        </h2>
        <p className="text-sm text-muted-foreground">Las cifras las calcula el motor con lo que has puesto; las frases son plantillas que se rellenan con ellas.</p>
      </header>
      <ul className="grid gap-2 rounded-xl border bg-card p-5 text-[15px]">
        {sentences.map((sentence) => (
          <li key={sentence}>{sentence}</li>
        ))}
      </ul>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-[13px] text-muted-foreground">Ventas</dt>
          <dd className="text-2xl font-semibold tabular-nums">{formatEuros(ind.ventas_total)}</dd>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-[13px] text-muted-foreground">Resultado</dt>
          <dd className={cn("text-2xl font-semibold tabular-nums", Number(ind.resultado_total) < 0 && "text-status-critical")}>{formatEuros(ind.resultado_total)}</dd>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-[13px] text-muted-foreground">Caja mínima</dt>
          <dd className={cn("text-2xl font-semibold tabular-nums", ind.meses_en_deficit.length > 0 && "text-status-critical")}>{formatEuros(ind.caja_minima.importe)}</dd>
        </div>
      </dl>
      {coherence && coherence.total > 0 ? (
        <section aria-label="Lo que conviene revisar" className="grid gap-2">
          <h3 className="text-sm font-semibold">Lo que conviene revisar antes de fiarte del resultado</h3>
          <ul className="grid gap-2">
            {coherence.avisos.map((issue) => (
              <li key={`${issue.codigo}-${issue.texto}`} className="flex items-start gap-2 text-sm">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-status-warning" />
                <span>
                  <span className="text-muted-foreground">Paso {issue.paso}: </span>
                  {issue.texto}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">No hay avisos: el plan parece coherente.</p>
      )}
      <Link href={`/simulador/${planId}/laboratorio`} className="inline-flex h-10 w-fit items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50">
        <FlaskConical aria-hidden className="size-4" />
        Probar escenarios en el laboratorio
      </Link>
    </div>
  );
}
