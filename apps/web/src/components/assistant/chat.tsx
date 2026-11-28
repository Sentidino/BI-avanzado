"use client";

import { ArrowUp, CircleAlert, Download, LayoutDashboard, LoaderCircle, Sparkles } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { HBarChart } from "@/components/cashflow/charts";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { Button } from "@/components/ui/button";
import type { AssistantEvent } from "@/lib/assistant/run";
import type { QueryRecord, Visualization } from "@/lib/assistant/tools";
import { csvAmount, toCsv } from "@/lib/csv";
import { COMPARISONS, parseFilters } from "@/lib/filters";
import { formatDate, formatDateTime, formatPeriodLong, formatValue, type Unit } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { cn } from "@/lib/utils";

const PAGES: Record<string, string> = {
  "/resumen": "Resumen ejecutivo",
  "/resultados": "Resultados",
  "/tesoreria": "Tesorería",
  "/clientes": "Clientes y cobros",
  "/ventas": "Ventas",
  "/compras": "Compras y stock",
  "/informes/flujo-de-caja-libre": "Flujo de caja libre",
  "/informes/perdidas-y-ganancias": "Pérdidas y ganancias",
  "/preguntar": "Preguntar",
};

/** Pantallas de Sentidiño BI+: el asistente responde como consultor y auditor. */
const BI_PLUS_PAGES: Record<string, string> = {
  "/bi-plus/situacion": "Situación de la empresa (tablero de gerencia de Sentidiño BI+)",
  "/bi-plus/recomendaciones": "Mejoras y recomendaciones (tablero de gerencia de Sentidiño BI+)",
  "/bi-plus": "Centro de auditoría (Sentidiño BI+)",
  "/bi-plus/hallazgos": "Hallazgos (Sentidiño BI+)",
  "/bi-plus/diagnostico": "Diagnóstico de negocio (Sentidiño BI+)",
  "/bi-plus/plan": "Plan de mejora (Sentidiño BI+)",
  "/bi-plus/fiscalidad": "Fiscalidad (Sentidiño BI+)",
  "/bi-plus/fiscalidad/declaraciones": "Declaraciones presentadas (Sentidiño BI+)",
  "/bi-plus/fiscalidad/parametros": "Parámetros fiscales (Sentidiño BI+)",
  "/bi-plus/fiscalidad/sociedades": "Impuesto sobre sociedades (Sentidiño BI+)",
  "/bi-plus/fiscalidad/deuda": "Deuda tributaria y pagos (Sentidiño BI+)",
};

/** Páginas de un plan del simulador: /simulador/12, /simulador/12/laboratorio, /simulador/12/asistente. */
const SIMULATOR_PAGE = /^\/simulador\/(\d+)(?:\/(laboratorio|asistente))?$/;

const BI_PLUS_SUGGESTIONS = [
  "¿Cómo está mi empresa, explicado de forma sencilla?",
  "¿Qué tres cosas debería mejorar primero y por qué?",
  "¿Puedo fiarme de estas cifras?",
  "¿Qué significa el fondo de maniobra y cómo está el mío?",
];

const SUGGESTIONS = [
  "¿Cómo va el resultado este año frente al anterior?",
  "¿Qué clientes me deben más de 90 días?",
  "¿En qué se ha ido más dinero este trimestre?",
  "¿Cómo ha evolucionado la caja en los últimos meses?",
];

type Turn = {
  id: number;
  pregunta: string;
  elemento?: string;
  estados: string[];
  respuesta?: string;
  verificada?: boolean;
  seguimiento: string[];
  grafica?: Visualization;
  consultas?: QueryRecord[];
  error?: string;
  pendiente: boolean;
};

const UNITS: Unit[] = ["moneda", "porcentaje", "dias", "unidades", "veces"];
const unitOf = (value: string): Unit => UNITS.find((unit) => unit === value) ?? "unidades";

function Chart({ grafica }: { grafica: Visualization }) {
  const unit = unitOf(grafica.unidad);
  const exportCsv = () => {
    const csv = toCsv(
      ["", ...grafica.series.map((s) => s.nombre)],
      grafica.filas.map((row) => [row.etiqueta, ...grafica.series.map((s) => (row.valores[s.id] === null ? null : csvAmount(row.valores[s.id] as string)))]),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    Object.assign(document.createElement("a"), { href: url, download: "respuesta.csv" }).click();
    URL.revokeObjectURL(url);
  };
  const first = grafica.series[0];
  return (
    <figure className="mt-3 rounded-lg border bg-card p-4">
      <figcaption className="mb-3 text-sm font-semibold">{grafica.titulo}</figcaption>
      {grafica.tipo === "lineas" && grafica.granularidad ? (
        <TrendChart
          points={grafica.filas.filter((row) => row.periodo).map((row) => ({ periodo: row.periodo as string, valores: row.valores }))}
          series={grafica.series}
          unit={unit}
          grain={grafica.granularidad}
          label={grafica.titulo}
          height={220}
        />
      ) : grafica.tipo === "barras" && first ? (
        <HBarChart
          rows={grafica.filas.slice(0, 12).map((row) => ({ nombre: row.etiqueta, valor: row.valores[first.id] ?? "0", tone: 1 as const }))}
          label={grafica.titulo}
          totalLabel="Sobre lo mostrado"
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="tabular w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="py-1.5 pr-4 font-medium" />
                {grafica.series.map((s) => (
                  <th key={s.id} scope="col" className="py-1.5 pr-4 text-right font-medium">
                    {s.nombre}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {grafica.filas.map((row, index) => (
                <tr key={index}>
                  <th scope="row" className="py-1.5 pr-4 text-left font-normal">
                    {row.periodo && grafica.granularidad ? formatPeriodLong(row.periodo, grafica.granularidad) : row.etiqueta}
                  </th>
                  {grafica.series.map((s) => (
                    <td key={s.id} className="py-1.5 pr-4 text-right">
                      {formatValue(row.valores[s.id] ?? null, unit)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={exportCsv}>
          <Download aria-hidden />
          Exportar
        </Button>
        <Button type="button" variant="outline" size="sm" disabled title="Los informes guardados llegan con los informes personalizados">
          <LayoutDashboard aria-hidden />
          Añadir a mi dashboard
        </Button>
      </div>
    </figure>
  );
}

function HowCalculated({ consultas }: { consultas: QueryRecord[] }) {
  const sync = consultas.find((c) => c.ultimaSincronizacion)?.ultimaSincronizacion;
  return (
    <details className="mt-3 rounded-lg border px-3 py-2 text-[13px]">
      <summary className="cursor-pointer font-medium outline-none select-none focus-visible:underline">Cómo se ha calculado</summary>
      <div className="mt-2 grid gap-3 text-muted-foreground">
        {consultas.map((consulta) => (
          <div key={consulta.id}>
            <ul className="grid gap-0.5">
              {consulta.metricas.map((metric) => (
                <li key={metric.id}>
                  <strong className="font-medium text-foreground">{metric.nombre}</strong>: {metric.formula}
                </li>
              ))}
            </ul>
            <p className="mt-1">
              Del {formatDate(consulta.periodo.desde)} al {formatDate(consulta.periodo.hasta)}
              {consulta.periodoComparacion
                ? `, comparado con del ${formatDate(consulta.periodoComparacion.desde)} al ${formatDate(consulta.periodoComparacion.hasta)}`
                : ""}
              {consulta.dimensiones.length ? `. Desglosado por ${consulta.dimensiones.join(" y ")}` : ""}
              {Object.keys(consulta.filtros).length
                ? `. Filtrado por ${Object.entries(consulta.filtros).map(([key, values]) => `${key} (${values.join(", ")})`).join("; ")}`
                : ""}
              .
            </p>
          </div>
        ))}
        <p>
          {sync ? `Datos de Odoo a ${formatDateTime(sync)}.` : "Sin fecha de sincronización."}{" "}
          {consultas.every((c) => c.fiable) ? "" : "El último cuadre con Odoo tiene diferencias."} Las cifras las calcula el motor;
          el asistente solo las elige y las explica.
        </p>
      </div>
    </details>
  );
}

/** Conversación con el asistente. La usan el panel lateral y la página Preguntar. */
export function Chat({
  pending,
  onConsumed,
  className,
}: {
  /** Pregunta o elemento que llega desde un botón «Preguntar a la IA». */
  pending?: { id: number; elemento?: string; pregunta?: string; palancas?: Record<string, unknown> } | null;
  onConsumed?: () => void;
  className?: string;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [element, setElement] = useState<string | undefined>();
  // Palancas del laboratorio que acompañan a la próxima pregunta (solo si llegó de un botón del simulador).
  const [levers, setLevers] = useState<Record<string, unknown> | undefined>();
  const busy = turns.some((turn) => turn.pendiente);
  const end = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  // Una petición nueva desde un botón «Preguntar a la IA» rellena el borrador (ajuste durante el render).
  const [seen, setSeen] = useState<number | null>(null);
  if (pending && pending.id !== seen) {
    setSeen(pending.id);
    setElement(pending.elemento);
    setLevers(pending.palancas);
    setDraft(pending.pregunta ?? (pending.elemento ? `Explícame «${pending.elemento}»: qué dice y a qué debería prestar atención.` : ""));
  }
  useEffect(() => {
    if (!pending) return;
    onConsumed?.();
    field.current?.focus();
  }, [pending, onConsumed]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [turns]);

  const context = () => {
    const state = parseFilters(Object.fromEntries(params.entries()), todayInMadrid());
    const onDashboard = pathname in PAGES && pathname !== "/preguntar";
    const simulator = SIMULATOR_PAGE.exec(pathname);
    if (simulator) {
      const plan = Number(simulator[1]);
      const where = simulator[2] === "laboratorio" ? "laboratorio de escenarios" : simulator[2] === "asistente" ? "asistente paso a paso del plan" : "plan";
      return { pagina: `Simulador de gestión: ${where}`, simulador: { plan, ...(levers && simulator[2] === "laboratorio" ? { palancas: levers } : {}) } };
    }
    if (pathname in BI_PLUS_PAGES) {
      const company = params.get("empresa");
      return { pagina: BI_PLUS_PAGES[pathname], ...(company && /^\d+$/.test(company) ? { empresa: company } : {}) };
    }
    return {
      pagina: PAGES[pathname] ?? undefined,
      ...(onDashboard
        ? {
            periodo: state.range,
            comparacion: COMPARISONS.find((c) => c.id === state.comparison)?.label,
            ...(state.company ? { empresa: String(state.company) } : {}),
            filtros: Object.fromEntries(Object.entries(state.cross).map(([key, value]) => [key, `identificador ${value}`])),
          }
        : {}),
    };
  };

  const send = async (question: string) => {
    const pregunta = question.trim();
    if (pregunta.length < 2 || busy) return;
    const id = Date.now();
    const elemento = element;
    const historial = turns
      .filter((turn) => turn.respuesta && turn.verificada)
      .slice(-6)
      .flatMap((turn) => [
        { role: "user" as const, text: turn.pregunta },
        { role: "assistant" as const, text: turn.respuesta as string },
      ]);
    setTurns((current) => [...current, { id, pregunta, elemento, estados: [], seguimiento: [], pendiente: true }]);
    setDraft("");
    setElement(undefined);
    setLevers(undefined);
    const patch = (change: Partial<Turn> | ((turn: Turn) => Partial<Turn>)) =>
      setTurns((current) => current.map((turn) => (turn.id === id ? { ...turn, ...(typeof change === "function" ? change(turn) : change) } : turn)));
    try {
      const response = await fetch("/api/asistente", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pregunta, historial, contexto: { ...context(), ...(elemento ? { elemento } : {}) } }),
      });
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        patch({ error: body?.error ?? "El asistente no está disponible ahora.", pendiente: false });
        return;
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          if (!part.startsWith("data: ")) continue;
          const event = JSON.parse(part.slice(6)) as AssistantEvent | { tipo: "fin" };
          if (event.tipo === "estado") patch((turn) => ({ estados: [...turn.estados, event.texto] }));
          else if (event.tipo === "grafica") patch({ grafica: event.grafica });
          else if (event.tipo === "calculo") patch({ consultas: event.consultas });
          else if (event.tipo === "respuesta") patch({ respuesta: event.texto, seguimiento: event.seguimiento, verificada: event.verificada });
          else if (event.tipo === "error") patch({ error: event.mensaje });
        }
      }
    } catch {
      patch({ error: "Se ha cortado la conexión con el asistente. Vuelve a intentarlo." });
    } finally {
      patch({ pendiente: false });
    }
  };

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
        {turns.length === 0 ? (
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">
              Pregunta por tus cifras en lenguaje normal. Cada número sale del motor de cálculo y se comprueba antes de
              enseñártelo.
            </p>
            <ul className="grid gap-2">
              {(pathname in BI_PLUS_PAGES ? BI_PLUS_SUGGESTIONS : SUGGESTIONS).map((suggestion) => (
                <li key={suggestion}>
                  <button
                    type="button"
                    onClick={() => send(suggestion)}
                    className="press w-full rounded-lg border bg-card px-3 py-2.5 text-left text-sm outline-none hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {suggestion}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ol className="grid gap-6">
            {turns.map((turn) => (
              <li key={turn.id} className="grid gap-3">
                <div className="ml-8 justify-self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm text-primary-foreground">
                  {turn.elemento ? <span className="mb-0.5 block text-xs opacity-80">Sobre: {turn.elemento}</span> : null}
                  {turn.pregunta}
                </div>
                <div className="min-w-0 text-sm">
                  {turn.pendiente ? (
                    <p className="flex items-center gap-2 text-muted-foreground">
                      <LoaderCircle aria-hidden className="size-4 animate-spin" />
                      {turn.estados.at(-1) ?? "Pensando"}…
                    </p>
                  ) : null}
                  {turn.error ? (
                    <p role="alert" className="flex items-start gap-2 text-destructive">
                      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                      {turn.error}
                    </p>
                  ) : null}
                  {turn.respuesta ? (
                    <div className={cn("leading-relaxed whitespace-pre-wrap", turn.verificada === false && "text-muted-foreground")}>
                      {turn.respuesta}
                    </div>
                  ) : null}
                  {turn.grafica && !turn.pendiente ? <Chart grafica={turn.grafica} /> : null}
                  {turn.consultas && !turn.pendiente ? <HowCalculated consultas={turn.consultas} /> : null}
                  {turn.seguimiento.length && !busy ? (
                    <ul className="mt-3 grid gap-1.5">
                      {turn.seguimiento.map((question) => (
                        <li key={question}>
                          <button
                            type="button"
                            onClick={() => send(question)}
                            className="press rounded-lg border px-3 py-1.5 text-left text-[13px] outline-none hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50"
                          >
                            {question}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        )}
        <div ref={end} />
      </div>
      <form
        className="border-t p-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send(draft);
        }}
      >
        {element ? (
          <p className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Sparkles aria-hidden className="size-3.5" />
            Sobre: <span className="font-medium text-foreground">{element}</span>
            <button type="button" className="ml-auto underline outline-none focus-visible:ring-2" onClick={() => setElement(undefined)}>
              Quitar
            </button>
          </p>
        ) : null}
        <div className="flex items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Tu pregunta</span>
            <textarea
              ref={field}
              rows={2}
              maxLength={1000}
              value={draft}
              placeholder="Pregunta por ingresos, márgenes, cobros, caja…"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  void send(draft);
                }
              }}
              className="w-full resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <Button type="submit" size="icon" disabled={busy || draft.trim().length < 2} aria-label="Enviar la pregunta">
            <ArrowUp aria-hidden />
          </Button>
        </div>
      </form>
    </div>
  );
}
