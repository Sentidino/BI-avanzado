"use client";

import { OctagonAlert, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";

import { simulateCashflow } from "@/app/(app)/informes/flujo-de-caja-libre/actions";
import { ChartCard } from "@/components/cashflow/chart-card";
import { ScenarioChart } from "@/components/cashflow/charts";
import { DecisionList } from "@/components/cashflow/decisions";
import { Button } from "@/components/ui/button";
import type { CashflowSimulation } from "@/lib/cashflow";
import type { Assumptions } from "@/lib/cashflow-assumptions";
import { formatEuros, formatMonth, formatMonthYearShort, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

type Props = {
  initial: CashflowSimulation;
  period: { desde: string; hasta: string };
  companies: number[];
  referenceLabel: string;
  /** Último día con datos reales del que parte la proyección. */
  startDate: string;
  startDateLabel: string;
};

type State = {
  crecimiento: number;
  diasCobro: number | null;
  diasPago: number | null;
  gastos: number;
  gastoNuevo: number;
  inversion: number;
  mesInversion: number;
  financiacion: number;
  mesFinanciacion: number;
};

const INITIAL: State = {
  crecimiento: 0,
  diasCobro: null,
  diasPago: null,
  gastos: 0,
  gastoNuevo: 0,
  inversion: 0,
  mesInversion: 1,
  financiacion: 0,
  mesFinanciacion: 1,
};

/** Los valores de los controles se envían tal cual, como texto: aquí no se calcula nada. */
function toAssumptions(state: State): Assumptions {
  return {
    crecimiento_ingresos_pct: String(state.crecimiento),
    dias_cobro: state.diasCobro === null ? null : String(state.diasCobro),
    dias_pago: state.diasPago === null ? null : String(state.diasPago),
    variacion_gastos_pct: String(state.gastos),
    gasto_mensual_nuevo: String(state.gastoNuevo),
    inversion_puntual: String(state.inversion),
    mes_inversion: state.mesInversion,
    financiacion_puntual: String(state.financiacion),
    mes_financiacion: state.mesFinanciacion,
  };
}

const SCENARIO_VAR = { prudente: "var(--chart-2)", esperado: "var(--chart-1)", optimista: "var(--chart-3)" } as const;

function Slider({
  label,
  hint,
  value,
  display,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  display: string;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium">{label}</span>
        <span className="tabular text-sm font-semibold">{display}</span>
      </span>
      <input
        type="range"
        className="slider mt-2"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
    </label>
  );
}

function MoneyField({
  label,
  hint,
  value,
  min,
  onChange,
  month,
  months,
  onMonth,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
  month?: number;
  months?: string[];
  onMonth?: (month: number) => void;
}) {
  const field =
    "h-10 rounded-md border border-input bg-transparent px-3 text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <div>
      <label className="block">
        <span className="text-sm font-medium">{label}</span>
        <span className="mt-2 flex gap-2">
          <span className="relative min-w-0 flex-1">
            <input
              type="number"
              inputMode="numeric"
              className={cn(field, "tabular w-full pr-8")}
              min={min}
              max={100000000}
              step={500}
              value={value === 0 ? "" : value}
              placeholder="0"
              onChange={(event) => {
                const next = Math.round(Number(event.target.value));
                onChange(Number.isFinite(next) ? Math.max(min, Math.min(next, 100000000)) : 0);
              }}
            />
            <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
              €
            </span>
          </span>
          {months && onMonth ? (
            <select
              aria-label={`Mes de: ${label}`}
              className={cn(field, "tabular w-24 shrink-0")}
              value={month}
              onChange={(event) => onMonth(Number(event.target.value))}
            >
              {months.map((m, index) => (
                <option key={m} value={index + 1}>
                  {formatMonthYearShort(m)}
                </option>
              ))}
            </select>
          ) : null}
        </span>
      </label>
      <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>
    </div>
  );
}

export function Simulator({ initial, period, companies, referenceLabel, startDate, startDateLabel }: Props) {
  const [state, setState] = useState<State>(INITIAL);
  const [result, setResult] = useState<CashflowSimulation>(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const request = useRef(0);
  const touched = useRef(false);

  useEffect(() => {
    if (!touched.current) return;
    const id = ++request.current;
    const timer = setTimeout(() => {
      startTransition(async () => {
        const response = await simulateCashflow({
          periodo: period,
          empresas: companies,
          supuestos: toAssumptions(state),
        });
        // Si el usuario ha seguido moviendo controles, esta respuesta ya es vieja.
        if (id !== request.current) return;
        if (response.ok) {
          setResult(response.data);
          setError(null);
        } else {
          setError(response.error);
        }
      });
    }, 280);
    return () => clearTimeout(timer);
  }, [state, period, companies]);

  const update = (patch: Partial<State>) => {
    touched.current = true;
    setState((current) => ({ ...current, ...patch }));
  };

  const { base, escenarios } = result.proyeccion;
  const months = escenarios[0]?.meses.map((m) => m.mes) ?? [];
  const baseCollection = base.dias_cobro === null ? null : Math.round(Number(base.dias_cobro));
  const basePayment = base.dias_pago === null ? null : Math.round(Number(base.dias_pago));
  const changed = JSON.stringify(state) !== JSON.stringify(INITIAL);

  return (
    <>
      <ChartCard
        title="Caja prevista en los próximos doce meses"
        description={
          <>
            Parte de los {formatEuros(base.caja)} que había a {startDateLabel} y del ritmo real de{" "}
            {referenceLabel}. Mueve un control y la proyección se recalcula al momento.
          </>
        }
        table={{
          columns: ["Mes", ...escenarios.map((s) => s.nombre)],
          rows: months.map((month, index) => [
            formatMonth(month),
            ...escenarios.map((s) => formatEuros(s.meses[index]?.caja ?? "0")),
          ]),
        }}
      >
        <div className={cn("transition-opacity duration-200", pending && "opacity-55")} aria-busy={pending}>
          <ul className="mb-5 grid gap-3 sm:grid-cols-3">
            {escenarios.map((scenario) => (
              <li key={scenario.id} className="rounded-lg border p-4">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span aria-hidden className="h-0.5 w-4 rounded-full" style={{ background: SCENARIO_VAR[scenario.id] }} />
                  {scenario.nombre}
                </div>
                <div className="mt-2 text-2xl font-semibold tracking-tight">{formatEuros(scenario.caja_final)}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">caja dentro de doce meses</div>
                {scenario.mes_ruptura ? (
                  <div className="mt-3 flex items-start gap-1.5 text-[13px] font-medium">
                    <OctagonAlert aria-hidden className="mt-px size-4 shrink-0 text-status-critical" />
                    Sin caja en {formatMonth(scenario.mes_ruptura)}
                  </div>
                ) : (
                  <div className="mt-3 text-[13px] text-muted-foreground">
                    Mínimo de {formatEuros(scenario.caja_minima)} en {formatMonth(scenario.mes_caja_minima)}
                  </div>
                )}
                <p className="mt-2 text-xs text-muted-foreground">{scenario.descripcion}</p>
              </li>
            ))}
          </ul>
          <ScenarioChart
            scenarios={escenarios}
            startCash={base.caja}
            startLabel={`Caja a ${startDateLabel}`}
            startAxisLabel={formatMonthYearShort(startDate)}
          />
        </div>

        <div className="mt-6 border-t pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold">Supuestos del escenario esperado</h4>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                Hoy: {formatEuros(base.ingresos_mensuales)} de ingresos al mes
                {base.margen_bruto_pct ? `, margen bruto del ${formatPercent(base.margen_bruto_pct)}` : ""} y{" "}
                {formatEuros(base.gastos_mensuales)} de gastos de estructura.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!changed}
              onClick={() => {
                touched.current = true;
                setState(INITIAL);
              }}
            >
              <RotateCcw aria-hidden />
              Restablecer
            </Button>
          </div>
          {error ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
            <Slider
              label="Crecimiento de ventas"
              display={`${state.crecimiento > 0 ? "+" : ""}${formatPercent(state.crecimiento)} al mes`}
              hint="0 % mantiene las ventas actuales."
              min={-10}
              max={10}
              step={0.5}
              value={state.crecimiento}
              onChange={(crecimiento) => update({ crecimiento })}
            />
            <Slider
              label="Gastos de estructura"
              display={`${state.gastos > 0 ? "+" : ""}${formatPercent(state.gastos)}`}
              hint="Personal y gastos generales frente a hoy."
              min={-30}
              max={30}
              step={1}
              value={state.gastos}
              onChange={(gastos) => update({ gastos })}
            />
            {baseCollection !== null ? (
              <Slider
                label="Días de cobro"
                display={`${state.diasCobro ?? baseCollection} días`}
                hint={`Ahora se cobra a ${baseCollection} días.`}
                min={0}
                max={Math.max(180, baseCollection + 30)}
                step={1}
                value={state.diasCobro ?? baseCollection}
                onChange={(diasCobro) => update({ diasCobro })}
              />
            ) : null}
            {basePayment !== null ? (
              <Slider
                label="Días de pago"
                display={`${state.diasPago ?? basePayment} días`}
                hint={`Ahora se paga a ${basePayment} días.`}
                min={0}
                max={Math.max(180, basePayment + 30)}
                step={1}
                value={state.diasPago ?? basePayment}
                onChange={(diasPago) => update({ diasPago })}
              />
            ) : null}
          </div>
          <div className="mt-6 grid gap-x-8 gap-y-6 lg:grid-cols-3">
            <MoneyField
              label="Gasto mensual nuevo"
              hint="Una contratación, un alquiler… En negativo, un ahorro."
              value={state.gastoNuevo}
              min={-10000000}
              onChange={(gastoNuevo) => update({ gastoNuevo })}
            />
            <MoneyField
              label="Inversión puntual"
              hint="Una compra de inmovilizado en el mes elegido."
              value={state.inversion}
              min={0}
              onChange={(inversion) => update({ inversion })}
              month={state.mesInversion}
              months={months}
              onMonth={(mesInversion) => update({ mesInversion })}
            />
            <MoneyField
              label="Financiación puntual"
              hint="Un préstamo o una ampliación de capital."
              value={state.financiacion}
              min={0}
              onChange={(financiacion) => update({ financiacion })}
              month={state.mesFinanciacion}
              months={months}
              onMonth={(mesFinanciacion) => update({ mesFinanciacion })}
            />
          </div>
          <p className="mt-6 text-xs text-muted-foreground">
            La proyección no incluye impuestos, intereses ni devolución de deuda. Es una simulación con
            supuestos explícitos, no una previsión estadística.
          </p>
        </div>
      </ChartCard>

      <section id="decisiones" aria-labelledby="decisiones-titulo" className="scroll-mt-52">
        <h2 id="decisiones-titulo" className="text-xl font-semibold tracking-tight">
          Qué decidir ahora
        </h2>
        <p className="mt-1 mb-4 max-w-[70ch] text-sm text-muted-foreground">
          Reglas financieras fijas aplicadas a tus cifras. Cada una enseña los datos que la disparan y
          cambia si cambias los supuestos de la proyección.
        </p>
        <div className={cn("transition-opacity duration-200", pending && "opacity-55")}>
          <DecisionList decisions={result.decisiones} />
        </div>
      </section>
    </>
  );
}
