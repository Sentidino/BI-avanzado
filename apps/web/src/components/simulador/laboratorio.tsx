"use client";

import { FlaskConical, Info, RotateCcw, TriangleAlert, Undo2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { runLabAction } from "@/app/(app)/simulador/[id]/laboratorio/actions";
import { Delta } from "@/components/simulador/delta";
import { AskHelp, LAB_QUESTIONS } from "@/components/simulador/ask-help";
import { EscenariosPanel } from "@/components/simulador/escenarios-panel";
import { SimExportButtons } from "@/components/simulador/export-buttons";
import { SimulationBadge } from "@/components/simulador/simulation-badge";
import { Button } from "@/components/ui/button";
import { formatDate, formatEuros, formatMonth, formatPercent } from "@/lib/format";
import {
  MAX_EVENTS,
  movedIn,
  NO_LEVERS,
  resetGroup,
  signedEuros,
  toPalancas,
  totalMoved,
  whatChanged,
  type Lab,
  type LabEvent,
  type LeverGroup,
  type Levers,
} from "@/lib/simulador-lab";
import { labSheets, SIM_LABEL } from "@/lib/simulador-export";
import { periodLabel } from "@/lib/simulador-schema";
import { leverLines, type ScenarioList } from "@/lib/simulador-scenarios";
import { cn } from "@/lib/utils";

import { CashChart, ResultChart, TornadoChart, WaterfallChart } from "./lab-charts";
import { describeEvent, EVENT_KINDS, EventEditor, LeverSlider, MonthSelect } from "./lever-controls";

const signedPct = (value: number) => `${value > 0 ? "+" : ""}${formatPercent(value)}`;

function Card({ title, value, children, alert }: { title: string; value: string; children: React.ReactNode; alert?: boolean }) {
  return (
    <li className={cn("grid content-start gap-1 rounded-xl border bg-card p-4", alert && "border-status-critical/50")}>
      <h3 className="text-[13px] font-medium text-muted-foreground">{title}</h3>
      <p className="text-2xl font-semibold tracking-[-0.02em] tabular">{value}</p>
      <div className="grid gap-0.5">{children}</div>
    </li>
  );
}

type Props = {
  planId: number;
  planName: string;
  initial: Lab;
  /** Parte del plan rellenado en el asistente, no del real de Odoo. */
  saved?: boolean;
  /** Los escenarios guardados del plan (solo con plan del asistente) o por qué no se han podido leer. */
  scenarios?: { list: ScenarioList | null; error: string | null };
  /** Pintar «Pregúntame»: ayuda activada en Ajustes y clave de Claude configurada. */
  help?: boolean;
};

export function Laboratorio({ planId, planName, initial, saved = false, scenarios = { list: null, error: null }, help = false }: Props) {
  const [lab, setLab] = useState<Lab>(initial);
  const [levers, setLevers] = useState<Levers>(NO_LEVERS);
  const [history, setHistory] = useState<Levers[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [opened, setOpened] = useState<{ name: string; key: string } | null>(null);
  // Con qué palancas se calculó lo que se ve: mientras no coincidan con las de ahora, no se exporta.
  const [labKey, setLabKey] = useState(() => JSON.stringify(NO_LEVERS));
  const [printedOn, setPrintedOn] = useState("");
  const request = useRef(0);
  const touched = useRef(false);
  const plan = initial.plan;
  const months = initial.base.meses;
  const moved = totalMoved(levers);
  const baseCollect = Number(plan.dias_cobro);
  const basePay = Number(plan.dias_pago);

  // Recalcula 300 ms después del último cambio; mientras tanto las cifras siguen visibles, atenuadas.
  useEffect(() => {
    if (!touched.current) return;
    const id = ++request.current;
    const timer = setTimeout(() => {
      startTransition(async () => {
        const response = await runLabAction({ id: planId, palancas: toPalancas(levers), guardado: saved });
        if (id !== request.current) return; // el usuario ha seguido moviendo: esta respuesta ya es vieja
        if (response.ok) {
          setLab(response.data);
          setLabKey(JSON.stringify(levers));
          setError(null);
        } else {
          setError(response.error);
        }
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [levers, planId, saved]);

  // La fecha de impresión se pone al imprimir: en el servidor y al hidratar no hay «hoy» fiable.
  useEffect(() => {
    const stamp = () => setPrintedOn(formatDate(new Date().toISOString().slice(0, 10)));
    window.addEventListener("beforeprint", stamp);
    return () => window.removeEventListener("beforeprint", stamp);
  }, []);

  // Aviso antes de abandonar un escenario con palancas movidas: aún no se guarda.
  useEffect(() => {
    if (moved === 0) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [moved]);

  const update = (patch: Partial<Levers> | ((current: Levers) => Levers)) => {
    touched.current = true;
    setLevers((current) => {
      const next = typeof patch === "function" ? patch(current) : { ...current, ...patch };
      if (JSON.stringify(next) === JSON.stringify(current)) return current;
      setHistory((past) => [...past.slice(-29), current]);
      return next;
    });
  };
  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    touched.current = true;
    setHistory((past) => past.slice(0, -1));
    setLevers(previous);
  };
  const addEvent = (event: LabEvent) => update((current) => ({ ...current, sucesos: [...current.sucesos, event] }));
  const removeEvent = (id: string) => update((current) => ({ ...current, sucesos: current.sucesos.filter((e) => e.id !== id) }));

  const { base, escenario, diferencias } = lab;
  const ind = escenario.indicadores;
  const equilibrium = ind.punto_de_equilibrio;
  const baseEq = base.indicadores.punto_de_equilibrio;
  const sentences = useMemo(() => whatChanged(lab), [lab]);
  const announce = `Resultado: ${formatEuros(ind.resultado_total)}, ${diferencias.resultado === "0.00" ? "igual que el plan" : `${formatEuros(Math.abs(Number(diferencias.resultado)))} ${Number(diferencias.resultado) > 0 ? "más" : "menos"} que el plan`}. Caja mínima: ${formatEuros(ind.caja_minima.importe)}.`;
  const lines = plan.ventas.map((l) => ({ id: l.id, nombre: l.nombre }));
  const positions = plan.puestos.map((p) => ({ id: p.id, nombre: p.nombre }));
  const dayMax = (base: number) => Math.max(180, Math.ceil(base) + 60);
  const period = periodLabel(plan.anio, plan.mes_inicio, plan.horizonte);
  // Una línea por palanca movida y por suceso, tal como las ve el usuario.
  const leverTexts = [...leverLines(levers, months), ...levers.sucesos.map((event) => describeEvent(event, months, lines, positions))];
  const scenarioName = opened && opened.key === JSON.stringify(levers) ? opened.name : null;

  const groupHeader = (group: LeverGroup, title: string) => (
    <div className="flex items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        {title}
        {movedIn(group, levers) > 0 ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">{movedIn(group, levers)} movida{movedIn(group, levers) > 1 ? "s" : ""}</span> : null}
      </h3>
      {movedIn(group, levers) > 0 ? (
        <button
          type="button"
          onClick={() => update((current) => resetGroup(group, current))}
          className="inline-flex items-center gap-1 rounded text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <RotateCcw aria-hidden className="size-3" />
          Restablecer
          <span className="sr-only"> {title}</span>
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          {saved || !initial.corte ? "Parte del plan que has rellenado en el asistente." : `Parte de lo que ha hecho ${initial.empresa.nombre ?? "la empresa"} en los últimos 12 meses (hasta ${formatMonth(initial.corte.slice(0, 7))}).`} Mueve una palanca y el motor recalcula el escenario frente al plan.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SimulationBadge />
          <SimExportButtons planName={planName} period={period} kind="escenario" disabled={labKey !== JSON.stringify(levers)} getSheets={() => labSheets({ lab, levers: leverTexts, scenarioName })} />
        </div>
      </div>

      {/* Solo al imprimir: qué plan es, qué se movió y la etiqueta en cada página. */}
      <div className="hidden print:grid print:gap-1">
        <p className="text-lg font-bold">{SIM_LABEL}</p>
        <p className="text-sm">
          {planName} · {period}
          {scenarioName ? ` · Escenario «${scenarioName}»` : ""}
          {printedOn ? ` · impreso el ${printedOn}` : ""}
        </p>
        <p className="text-sm">{leverTexts.length > 0 ? `Palancas movidas: ${leverTexts.join("; ")}.` : "Sin palancas movidas: el escenario es igual que el plan."}</p>
      </div>
      <p aria-hidden className="fixed inset-x-0 bottom-0 hidden text-center text-[10px] font-semibold tracking-wide text-neutral-600 print:block">
        {SIM_LABEL}
      </p>

      {initial.avisos.length > 0 ? (
        <details className="rounded-xl border bg-card px-4 py-3 text-sm">
          <summary className="flex cursor-pointer items-center gap-2 font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <Info aria-hidden className="size-4 text-muted-foreground" />
            {initial.avisos.length} aviso{initial.avisos.length > 1 ? "s" : ""} sobre el punto de partida
            {initial.fiable ? null : <span className="rounded-full bg-status-critical/10 px-2 py-0.5 text-[11px] font-semibold text-status-critical">Datos poco fiables</span>}
          </summary>
          <ul className="mt-3 grid list-disc gap-1.5 pl-5 text-[13px] text-muted-foreground">
            {initial.avisos.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <aside aria-label="Palancas" className="grid gap-5 rounded-2xl border bg-card p-4 sm:p-5 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto print:hidden">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <FlaskConical aria-hidden className="size-4" />
              Palancas
            </h2>
            <div className="flex gap-1.5">
              <Button type="button" variant="outline" size="sm" onClick={undo} disabled={history.length === 0}>
                <Undo2 aria-hidden />
                Deshacer
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => update(NO_LEVERS)} disabled={moved === 0}>
                <RotateCcw aria-hidden />
                Todo al plan
              </Button>
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            El punto en cada deslizador marca el valor del plan. <span aria-hidden className="mr-0.5 inline-block size-1.5 rounded-full bg-primary align-middle" />Un punto junto al nombre indica que la has movido.
          </p>

          <section aria-label="Ventas" className="grid gap-4">
            {groupHeader("ventas", "Ventas")}
            <LeverSlider label="Volumen de ventas" unit="%" hint={`Más o menos unidades vendidas. Arrastra las compras y los cobros. Ventas del plan: ${formatEuros(base.indicadores.ventas_total)}.`} value={levers.volumen} planValue={0} min={-50} max={50} step={1} onChange={(volumen) => update({ volumen })} describe={signedPct} />
            <LeverSlider label="Precio de venta" unit="%" hint="Sube o baja lo que cobras sin vender más unidades: mejora el margen sin cambiar el coste." value={levers.precio} planValue={0} min={-20} max={30} step={0.5} onChange={(precio) => update({ precio })} describe={signedPct} />
          </section>

          <section aria-label="Costes" className="grid gap-4 border-t pt-4">
            {groupHeader("costes", "Costes")}
            <LeverSlider label="Subida de proveedores" unit="%" hint="Lo que te cobran de más (o de menos) tus proveedores por lo que compras para vender." value={levers.proveedores} planValue={0} min={-20} max={40} step={1} onChange={(proveedores) => update({ proveedores })} describe={signedPct} />
            {levers.proveedores !== 0 ? (
              <div className="grid gap-1">
                <span className="text-[13px] font-medium">Desde cuándo</span>
                <MonthSelect label="Mes desde el que suben los proveedores" months={months} value={levers.proveedoresDesde} onChange={(proveedoresDesde) => update({ proveedoresDesde })} />
              </div>
            ) : null}
            <LeverSlider label="Gastos fijos" unit="%" hint="Alquiler, suministros, servicios…: lo que pagas aunque no vendas." value={levers.gastos} planValue={0} min={-30} max={30} step={1} onChange={(gastos) => update({ gastos })} describe={signedPct} />
          </section>

          <section aria-label="Equipo" className="grid gap-4 border-t pt-4">
            {groupHeader("equipo", "Equipo")}
            <LeverSlider label="Coste de personal" unit="%" hint="Sube o baja el coste de toda la plantilla (por ejemplo, una subida salarial)." value={levers.personal} planValue={0} min={-30} max={30} step={1} onChange={(personal) => update({ personal })} describe={signedPct} />
            <EventEditor kinds={EVENT_KINDS.equipo} events={levers.sucesos} months={months} lines={lines} positions={positions} max={MAX_EVENTS} onAdd={addEvent} onRemove={removeEvent} />
          </section>

          <section aria-label="Cobros y pagos" className="grid gap-4 border-t pt-4">
            {groupHeader("cobros", "Cobros y pagos")}
            <LeverSlider label="Días de cobro" unit="días" hint={`Cuánto tardan en pagarte tus clientes. No cambia el resultado, solo la caja. Plan: ${Math.round(baseCollect)} días.`} value={levers.diasCobro ?? baseCollect} planValue={baseCollect} min={0} max={dayMax(baseCollect)} step={1} onChange={(diasCobro) => update({ diasCobro })} describe={(v) => `${v} días`} />
            <LeverSlider label="Días de pago" unit="días" hint={`Cuánto tardas tú en pagar a tus proveedores. Plan: ${Math.round(basePay)} días.`} value={levers.diasPago ?? basePay} planValue={basePay} min={0} max={dayMax(basePay)} step={1} onChange={(diasPago) => update({ diasPago })} describe={(v) => `${v} días`} />
          </section>

          <section aria-label="Sucesos" className="grid gap-4 border-t pt-4">
            {groupHeader("sucesos", "Sucesos")}
            <EventEditor kinds={EVENT_KINDS.sucesos} events={levers.sucesos} months={months} lines={lines} positions={positions} max={MAX_EVENTS} onAdd={addEvent} onRemove={removeEvent} />
          </section>
        </aside>

        <div className="grid min-w-0 gap-6" aria-busy={pending}>
          {/* Región viva: anuncia el cambio sin que haga falta volver a leer toda la pantalla. */}
          <div role="status" aria-live="polite" className="sr-only">
            {announce}
          </div>
          {error ? (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              {error}
            </p>
          ) : null}

          <ul aria-label={`Resultados de ${planName}`} className={cn("grid gap-3 sm:grid-cols-2 xl:grid-cols-4 transition-opacity duration-200", pending && "opacity-55")}>
            <Card title="Ventas del periodo" value={formatEuros(ind.ventas_total)}>
              <Delta value={diferencias.ventas} text={`${signedEuros(diferencias.ventas)} frente al plan`} />
            </Card>
            <Card title="Resultado del periodo" value={formatEuros(ind.resultado_total)}>
              <Delta value={diferencias.resultado} text={`${signedEuros(diferencias.resultado)}${diferencias.resultado_pct ? ` (${signedPct(Number(diferencias.resultado_pct))})` : ""}`} />
              <span className="text-xs text-muted-foreground">Plan: {formatEuros(base.indicadores.resultado_total)}</span>
            </Card>
            <Card title="Caja mínima" value={formatEuros(ind.caja_minima.importe)} alert={ind.meses_en_deficit.length > 0}>
              <Delta value={diferencias.caja_minima} text={`${signedEuros(diferencias.caja_minima)} frente al plan`} />
              {ind.meses_en_deficit.length > 0 ? (
                <span className="inline-flex items-start gap-1 text-[13px] font-medium text-status-critical">
                  <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  Sin caja desde {formatMonth(ind.meses_en_deficit[0] as string)}
                </span>
              ) : (
                <span className="text-xs text-muted-foreground">en {formatMonth(ind.caja_minima.mes)}</span>
              )}
            </Card>
            <Card title="Punto de equilibrio" value={equilibrium.evaluable ? formatEuros(equilibrium.ventas_mensuales_necesarias ?? "0") : "No evaluable"}>
              {equilibrium.evaluable ? (
                <>
                  <span className="text-xs text-muted-foreground">ventas al mes para no perder · vendes {formatEuros(equilibrium.ventas_mensuales_medias ?? "0")}</span>
                  {baseEq.evaluable ? <span className="text-xs text-muted-foreground">Plan: {formatEuros(baseEq.ventas_mensuales_necesarias ?? "0")}</span> : null}
                </>
              ) : (
                <span className="text-xs text-muted-foreground">{equilibrium.motivo}</span>
              )}
            </Card>
          </ul>

          <section aria-labelledby="que-cambio" className="grid gap-2 rounded-xl border bg-card p-5">
            <h2 id="que-cambio" className="text-base font-semibold tracking-tight">
              ¿Qué ha cambiado?
            </h2>
            <ul className={cn("grid gap-1.5 text-sm transition-opacity duration-200", pending && "opacity-55")}>
              {sentences.map((sentence) => (
                <li key={sentence}>{sentence}</li>
              ))}
            </ul>
            {escenario.alertas.map((alert) => (
              <p key={alert.codigo} className="flex items-start gap-2 text-[13px] text-muted-foreground">
                <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {alert.texto}
              </p>
            ))}
          </section>

          {help ? <AskHelp questions={LAB_QUESTIONS} palancas={toPalancas(levers)} /> : null}

          <EscenariosPanel planId={planId} saved={saved} initial={scenarios.list} initialError={scenarios.error} levers={levers} moved={moved} months={months} planName={planName} period={period} onOpen={(next, name) => {
            update(() => next);
            setOpened({ name, key: JSON.stringify(next) });
          }} />

          <div className={cn("grid gap-6 transition-opacity duration-200", pending && "opacity-55")}>
            <CashChart lab={lab} />
            <ResultChart lab={lab} />
            <WaterfallChart lab={lab} />
            <TornadoChart lab={lab} />
          </div>

          <p className="text-xs text-muted-foreground">
            Simulación con tus datos: no es una previsión ni un consejo fiscal. Quedan fuera el IVA, el impuesto por tramos, las existencias y las retenciones.
            {Object.keys(initial.fuera_del_plan).length > 0 ? ` Odoo tiene además importes que el simulador no recoge (${Object.keys(initial.fuera_del_plan).join(", ").replaceAll("_", " ")}).` : ""}
          </p>
        </div>
      </div>
    </div>
  );
}
