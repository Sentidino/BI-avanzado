import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { after } from "next/server";

import { ChartCard, LegendItem } from "@/components/cashflow/chart-card";
import { BridgeChart, HBarChart, type HBarRow } from "@/components/cashflow/charts";
import { SEVERITY } from "@/components/cashflow/decisions";
import { BarsSwitch, SwitchButtons } from "@/components/dashboard/bars-switch";
import { AgingCard, BarsCard, TrendCard } from "@/components/dashboard/blocks";
import { EntriesTable } from "@/components/dashboard/entries-table";
import { DataFooter, FilterBar, type CrossLabel } from "@/components/dashboard/filter-bar";
import { InvoicesTable } from "@/components/dashboard/invoices-table";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { BiPlusBlockView } from "@/components/reports/bi-plus-blocks";
import { PinButton } from "@/components/reports/pin-button";
import { DashboardEmpty, DashboardError, SectionTitle } from "@/components/dashboard/states";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getCashflowReport, type CashflowDecision } from "@/lib/cashflow";
import {
  getBreakdown,
  getCompanies,
  getEntries,
  getInvoices,
  getKpis,
  getSeries,
  getTotals,
  trailingYear,
  trendRange,
  type BreakdownRow,
  type DashboardMeta,
  type Entries,
  type Invoices,
  type Kpi,
  type SeriesPoint,
} from "@/lib/dashboard";
import { attempt, EngineError } from "@/lib/engine";
import { selectedCompany } from "@/lib/company";
import { CROSS_KEYS, engineFilters, filterHref, parseFilters, type CrossKey, type FilterState } from "@/lib/filters";
import { formatDateTime, formatEurosExact, formatPeriodLong, formatValue, type Unit } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { PNL_LINES, PNL_METRICS, pnlSteps } from "@/lib/pnl";
import type {
  AgingElement,
  BarsElement,
  BiPlusElement,
  BridgeElement,
  DecisionsElement,
  EntriesElement,
  InvoicesElement,
  KpiElement,
  LinesElement,
  ReportConfig,
  ReportElement,
  TextElement,
  TrendElement,
} from "@/lib/reports/schema";
import { isPinnable, MY_DASHBOARD, pinKey } from "@/lib/dashboard-pins";
import { loadBiPlusBlocks, type BlockResult } from "@/lib/reports/bi-plus-blocks";
import { applyLayout, elementLabel, flowWidths, type Layout } from "@/lib/reports/layout";
import { recordReportRun } from "@/lib/reports/runs";
import { RESTRICTED_MESSAGE } from "@/lib/scope";
import { cn } from "@/lib/utils";

/**
 * Pinta un informe a partir de su configuración. Aquí no hay cifras ni reglas de negocio: cada
 * elemento pide sus datos al motor con los filtros de la URL y se dibuja con los mismos
 * componentes de siempre.
 */
type Raw = Record<string, string | string[] | undefined>;

const CROSS_LABELS: Record<CrossKey, string> = {
  linea: "Partida",
  cuenta: "Cuenta",
  cliente: "Cliente",
  proveedor: "Proveedor",
  categoria: "Categoría",
  producto: "Producto",
  comercial: "Comercial",
  contacto: "Contacto",
};
/** Orden en que se enseñan los filtros activos. */
const LABEL_ORDER: CrossKey[] = ["linea", "cuenta", "cliente", "proveedor", "categoria", "producto", "comercial", "contacto"];

const isCross = (value: string): value is CrossKey => (CROSS_KEYS as readonly string[]).includes(value);

/** Qué filtros cruzados admite una consulta y cuáles se aplican como otra dimensión. */
function scopeOf(state: FilterState, applies: string[]): { cross: CrossKey[]; extra: Record<string, number[]> } {
  const cross: CrossKey[] = [];
  const extra: Record<string, number[]> = {};
  for (const item of applies) {
    const [from, to] = item.split(":") as [string, string | undefined];
    if (!isCross(from)) continue;
    if (!to || to === from) cross.push(from);
    else if (state.cross[from]) extra[to] = [Number(state.cross[from])];
  }
  return { cross, extra };
}

const usesLines = (element: ReportElement) =>
  element.tipo === "grafica" &&
  (element.forma === "partidas" ||
    (element.forma === "cascada" && !element.destino) ||
    (element.forma === "evolucion" && element.sigue_partida) ||
    (element.forma === "barras" && element.metrica_de_partida));

/** Filtros cruzados que tienen efecto en este informe. Los demás se ignoran aunque vengan en la URL. */
function usedCrossKeys(report: ReportConfig): Set<CrossKey> {
  const keys = new Set<CrossKey>();
  const add = (items: string[]) => {
    for (const item of items) {
      const from = item.split(":")[0] ?? "";
      if (isCross(from)) keys.add(from);
    }
  };
  for (const element of report.elementos) {
    add(element.aplica);
    if (element.tipo === "kpi") for (const group of element.grupos) add(group.aplica);
    if (element.tipo === "grafica" && element.forma === "barras") {
      if (element.filtra && !element.destino) keys.add(element.filtra);
      if (element.requiere) keys.add(element.requiere);
    }
    if (usesLines(element)) keys.add("linea");
  }
  return keys;
}

function viewState(report: ReportConfig, raw: Raw, today: string, company: number | null): FilterState {
  const withDefaults: Raw = raw.periodo || raw.desde ? raw : { ...raw, periodo: report.filtros.periodo };
  const state = parseFilters(withDefaults, today, company);
  const used = usedCrossKeys(report);
  const cross: FilterState["cross"] = {};
  for (const key of CROSS_KEYS) if (used.has(key) && state.cross[key]) cross[key] = state.cross[key];
  if (cross.linea && !PNL_LINES[cross.linea] && report.elementos.some(usesLines)) delete cross.linea;
  for (const [child, parent] of Object.entries(report.filtros.dependencias) as [CrossKey, CrossKey][]) {
    if (!cross[parent]) delete cross[child];
  }
  return { ...state, cross, grain: report.filtros.detalle_fijo ? "mes" : state.grain };
}

type Loaded =
  | { tipo: "kpi"; kpis: Kpi[]; meta: DashboardMeta }
  | { tipo: "evolucion"; puntos: SeriesPoint[]; ids: string[]; nombres: Record<string, string>; unidad: Unit }
  | { tipo: "filas"; filas: BreakdownRow[]; alternativa?: BreakdownRow[] }
  | { tipo: "apuntes"; inicial: Entries; filtros: Record<string, (number | string)[]> }
  | { tipo: "facturas"; inicial: Invoices; filtros: Record<string, number[]> }
  /** El usuario no puede ver este elemento: por su cartera comercial o por su módulo. */
  | { tipo: "restringido"; mensaje: string }
  | { tipo: "nada" };

const isRestricted = (error: unknown) => error instanceof EngineError && error.kind === "restricted";

/** Carga un elemento. Lo que el usuario no puede ver se oculta sin romper el resto del informe. */
async function loadSafely(tenantId: string, element: ReportElement, state: FilterState, today: string): Promise<Loaded> {
  try {
    return await loadElement(tenantId, element, state, today);
  } catch (error) {
    if (isRestricted(error)) return { tipo: "restringido", mensaje: error instanceof Error ? error.message : RESTRICTED_MESSAGE };
    throw error;
  }
}

async function loadElement(tenantId: string, element: ReportElement, state: FilterState, today: string): Promise<Loaded> {
  const line = state.cross.linea ? PNL_LINES[state.cross.linea] : undefined;
  switch (element.tipo) {
    case "kpi": {
      let denied = RESTRICTED_MESSAGE;
      const loaded = await Promise.all(
        element.grupos.map((group) => {
          const scope = scopeOf(state, group.aplica);
          // Un grupo que el usuario no puede ver se omite; los demás se muestran.
          return getKpis(tenantId, group.metricas, state, scope.cross, scope.extra).catch((error: unknown) => {
            if (!isRestricted(error)) throw error;
            denied = (error as Error).message;
            return null;
          });
        }),
      );
      const groups = loaded.filter((group) => group !== null);
      const first = groups[0];
      if (!first) return loaded.length ? { tipo: "restringido", mensaje: denied } : { tipo: "nada" };
      return { tipo: "kpi", kpis: groups.flatMap((group) => group.kpis), meta: first.meta };
    }
    case "grafica": {
      if (element.forma === "evolucion") {
        const ids = element.sigue_partida && line ? [line.metric] : element.metricas;
        const scope = scopeOf(state, element.aplica);
        const result = await getSeries(tenantId, ids, state, {
          range: element.rango === "12m" ? trailingYear(state.range.hasta, today) : trendRange(state, today),
          cross: scope.cross,
          extra: scope.extra,
        });
        return {
          tipo: "evolucion",
          puntos: result.puntos,
          ids,
          nombres: Object.fromEntries(ids.map((id) => [id, element.nombres?.[id] ?? result.metricas[id]?.nombre ?? id])),
          unidad: result.metricas[ids[0] ?? ""]?.unidad ?? "moneda",
        };
      }
      if (element.forma === "barras") {
        if (element.requiere && !state.cross[element.requiere]) return { tipo: "filas", filas: [] };
        const metric = element.metrica_de_partida ? line?.metric : element.metrica;
        if (!metric) return { tipo: "filas", filas: [] };
        const cross = scopeOf(state, element.aplica).cross;
        const [filas, alternativa] = await Promise.all([
          getBreakdown(tenantId, metric, element.dimension, state, { cross, limit: element.limite }),
          element.alternativa ? getBreakdown(tenantId, metric, element.alternativa.dimension, state, { cross, limit: element.alternativa.limite }) : undefined,
        ]);
        return { tipo: "filas", filas, alternativa };
      }
      if (element.forma === "antiguedad") {
        const filas = await getBreakdown(tenantId, element.metrica, "antiguedad", state, {
          cross: scopeOf(state, element.aplica).cross,
        });
        return { tipo: "filas", filas };
      }
      return { tipo: "nada" };
    }
    case "tabla": {
      if (element.fuente === "apuntes") {
        const applies = scopeOf(state, element.aplica).cross;
        const selected = applies.includes("linea") ? state.cross.linea : undefined;
        const filtros: Record<string, (number | string)[]> = {
          ...engineFilters(state),
          linea: selected && element.lineas.includes(selected) ? [selected] : element.lineas,
          ...(applies.includes("cuenta") && state.cross.cuenta ? { cuenta: [Number(state.cross.cuenta)] } : {}),
        };
        const inicial = await getEntries(tenantId, { periodo: state.range, filtros, limite: 50 });
        return { tipo: "apuntes", inicial, filtros };
      }
      const filtros: Record<string, number[]> = {
        ...(state.company ? { empresa: [state.company] } : {}),
        ...scopeOf(state, element.aplica).extra,
      };
      const tipo = element.clase;
      const inicial = element.pendientes
        ? await getInvoices(tenantId, { tipo, periodo: state.range, pendientes: true, filtros, orden: "vencimiento", sentido: "asc", limite: 50 })
        : await getInvoices(tenantId, { tipo, periodo: state.range, filtros, limite: 50 });
      return { tipo: "facturas", inicial, filtros };
    }
    default:
      return { tipo: "nada" };
  }
}

type Label = { value: string; found: boolean };
type Context = {
  path: string;
  state: FilterState;
  today: string;
  labels: Partial<Record<CrossKey, Label>>;
  dependents: (key: CrossKey) => CrossKey[];
  totals: Record<string, string | null>;
  decisions: CashflowDecision[];
  /** Datos de los bloques de BI+ del informe, por identificador de elemento. */
  biPlus: Map<string, BlockResult>;
  slug: string;
};

/** Enlace de un destino configurado: un ancla de esta página u otra página con los mismos filtros. */
function linkTo(context: Context, target: string, hash?: string): string {
  if (target.startsWith("#")) return filterHref(context.path, context.state, { hash: target.slice(1) });
  return filterHref(target, { ...context.state, cross: {} }, hash ? { hash } : {});
}

/** Textos del elemento, con la variante de filtro activo si la hay. */
function textsOf(element: ReportElement, context: Context) {
  const variant = element.con_filtro;
  const label = variant ? context.labels[variant.filtro] : undefined;
  const active = Boolean(variant && label);
  const value = label ? (variant?.filtro === "linea" ? label.value.toLowerCase() : label.value) : "";
  const fill = (text: string | undefined) => text?.replaceAll("{valor}", value);
  const empty = "vacio" in element ? element.vacio : undefined;
  return {
    active,
    label,
    title: (active && fill(variant?.titulo)) || element.titulo || "",
    description: (active && fill(variant?.descripcion)) || element.descripcion || "",
    empty: (active && fill(variant?.vacio)) || empty || "",
  };
}

function Kpis({ element, data, context }: { element: KpiElement; data: Kpi[]; context: Context }) {
  const href = (id: string) => {
    const target = element.enlaces?.[id] ?? element.enlace;
    return target ? linkTo(context, target) : undefined;
  };
  if (element.destacado) {
    const [hero, ...rest] = data;
    return (
      <section aria-label="Indicadores" className="grid gap-3 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]">
        {hero ? <KpiCard kpi={hero} href={href(hero.id)} hero /> : null}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rest.map((kpi) => (
            <KpiCard key={kpi.id} kpi={kpi} href={href(kpi.id)} />
          ))}
        </div>
      </section>
    );
  }
  return (
    <section aria-label="Indicadores" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.map((kpi) => (
        <KpiCard key={kpi.id} kpi={kpi} href={href(kpi.id)} />
      ))}
    </section>
  );
}

function Trend({ element, data, context }: { element: TrendElement; data: Extract<Loaded, { tipo: "evolucion" }>; context: Context }) {
  const texts = textsOf(element, context);
  const { state, path } = context;
  const line = state.cross.linea ? PNL_LINES[state.cross.linea] : undefined;
  const series = data.ids.map((id) => {
    if (element.sigue_partida && line) return { id, nombre: line.nombre };
    // Con un solo valor filtrado (un cliente, un banco), la serie lleva su nombre.
    if (texts.active && texts.label?.found && data.ids.length === 1) return { id, nombre: texts.label.value };
    return { id, nombre: data.nombres[id] ?? id };
  });
  const id = element.ancla ?? element.id;
  if (element.detalle) {
    return (
      <TrendCard
        id={id}
        title={texts.title}
        description={texts.description}
        points={data.puntos}
        series={series}
        unit={data.unidad}
        path={path}
        state={state}
        bottom={element.fondo ?? id}
      />
    );
  }
  return (
    <div id={element.ancla} className="scroll-mt-52">
      <ChartCard
        title={texts.title}
        description={texts.description}
        table={{
          columns: ["Mes", ...series.map((s) => s.nombre)],
          rows: data.puntos.map((point) => [
            formatPeriodLong(point.periodo, state.grain),
            ...series.map((s) => formatValue(point.valores[s.id] ?? null, data.unidad)),
          ]),
        }}
      >
        <TrendChart points={data.puntos} series={series} unit={data.unidad} grain={state.grain} label={texts.title} />
      </ChartCard>
    </div>
  );
}

function Bars({ element, rows, alternative, context }: { element: BarsElement; rows: BreakdownRow[]; alternative?: BreakdownRow[]; context: Context }) {
  const texts = textsOf(element, context);
  if (!element.destino && element.alternativa && alternative) {
    // Dos vistas de la misma métrica, ya calculadas: el selector no pide nada al cambiar.
    const alt = element.alternativa;
    const common = { title: texts.title, empty: texts.empty, path: context.path, state: context.state, totalLabel: element.total, toolbar: <SwitchButtons /> };
    return (
      <BarsSwitch
        label={`Ver ${texts.title.toLowerCase()}`}
        options={[
          { id: "principal", label: alt.etiqueta_principal },
          { id: "alternativa", label: alt.etiqueta },
        ]}
        views={{
          principal: <BarsCard {...common} description={texts.description} rows={rows} column={element.columna} cross={element.filtra} clears={element.limpia} hash={element.salto} />,
          alternativa: <BarsCard {...common} description={alt.descripcion ?? texts.description} rows={alternative} column={alt.columna} />,
        }}
      />
    );
  }
  if (!element.destino) {
    return (
      <BarsCard
        title={texts.title}
        description={texts.description}
        rows={rows}
        column={element.columna}
        empty={texts.empty}
        path={context.path}
        state={context.state}
        cross={element.filtra}
        clears={element.limpia}
        hash={element.salto}
        totalLabel={element.total}
      />
    );
  }
  // El clic no filtra este informe: abre otro con esa barra ya filtrada.
  const destination = element.destino;
  const bars: HBarRow[] = rows.map((row) => ({
    nombre: row.nombre,
    valor: row.valor,
    tone: 1 as const,
    href:
      element.filtra && row.id
        ? filterHref(destination, { ...context.state, cross: {} }, { cross: { [element.filtra]: row.id }, hash: element.salto })
        : undefined,
  }));
  return (
    <ChartCard
      title={texts.title}
      description={texts.description}
      table={{ columns: [element.columna, element.columna_valor], rows: rows.map((row) => [row.nombre, formatEurosExact(row.valor)]), links: bars.map((bar) => bar.href) }}
    >
      {bars.length ? (
        <HBarChart rows={bars} label={texts.title} totalLabel={element.total} />
      ) : (
        <p className="py-6 text-sm text-muted-foreground">{texts.empty}</p>
      )}
    </ChartCard>
  );
}

function Lines({ element, context }: { element: LinesElement; context: Context }) {
  const { state, path, totals } = context;
  const line = state.cross.linea ?? null;
  const rows: HBarRow[] = Object.entries(PNL_LINES)
    .filter(([, info]) => info.gasto && Number(totals[info.metric] ?? "0") !== 0)
    .map(([id, info]) => ({
      nombre: info.nombre,
      valor: totals[info.metric] ?? "0",
      tone: 1 as const,
      selected: line === id,
      // Un segundo clic en la misma barra quita el filtro.
      href: filterHref(path, state, {
        cross: { linea: line === id ? null : id, ...Object.fromEntries(context.dependents("linea").map((key) => [key, null])) },
        hash: element.salto,
      }),
    }))
    .sort((a, b) => Number(b.valor) - Number(a.valor));
  return (
    <ChartCard
      title={element.titulo ?? "Gastos por partida"}
      description={element.descripcion}
      table={{ columns: ["Partida", "Importe"], rows: rows.map((row) => [row.nombre, formatEurosExact(row.valor)]), links: rows.map((row) => row.href) }}
    >
      {rows.length ? (
        <HBarChart rows={rows} label="Gastos del periodo por partida" totalLabel={element.total} />
      ) : (
        <p className="text-sm text-muted-foreground">{element.vacio}</p>
      )}
    </ChartCard>
  );
}

function Bridge({ element, context }: { element: BridgeElement; context: Context }) {
  const { state, path } = context;
  const steps = pnlSteps(context.totals);
  const href = (line: string) =>
    element.destino && !element.destino.startsWith("#")
      ? filterHref(element.destino, { ...state, cross: {} }, { cross: { linea: line }, hash: element.salto })
      : filterHref(path, state, {
          cross: { linea: line, ...Object.fromEntries(context.dependents("linea").map((key) => [key, null])) },
          hash: element.salto,
        });
  return (
    <ChartCard
      title={element.titulo ?? "De los ingresos al resultado"}
      description={element.descripcion}
      legend={
        <>
          <LegendItem color="var(--chart-positive)" label="Suma" />
          <LegendItem color="var(--chart-negative)" label="Resta" />
          <LegendItem color="var(--chart-total)" label="Subtotal" />
        </>
      }
      table={{
        columns: ["Concepto", "Importe"],
        rows: steps.map((step) => [step.tipo === "paso" ? `   ${step.nombre}` : step.nombre.toUpperCase(), formatEurosExact(step.valor)]),
        links: steps.map((step) => (step.linea ? href(step.linea) : null)),
      }}
    >
      <BridgeChart
        steps={steps}
        notes={{}}
        label="Cascada de ingresos a resultado"
        hrefs={Object.fromEntries(steps.filter((step) => step.linea).map((step) => [step.id, href(step.linea as string)]))}
      />
    </ChartCard>
  );
}

function Aging({ element, rows, context }: { element: AgingElement; rows: BreakdownRow[]; context: Context }) {
  const texts = textsOf(element, context);
  return <AgingCard title={texts.title} description={texts.description} rows={rows} empty={texts.empty} />;
}

function EntriesSection({ element, data, context }: { element: EntriesElement; data: Extract<Loaded, { tipo: "apuntes" }>; context: Context }) {
  const texts = textsOf(element, context);
  const { state } = context;
  const active = LABEL_ORDER.filter((key) => element.aplica.includes(key) && context.labels[key]);
  const lead =
    element.describe_filtros && active.length
      ? `Filtrados por ${active.map((key) => `${CROSS_LABELS[key].toLowerCase()} ${context.labels[key]?.value}`).join(" y ")}. Cada fila enlaza con su asiento en Odoo.`
      : texts.description;
  return (
    <section aria-label={texts.title} className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
      <SectionTitle id={element.ancla ?? element.id} title={texts.title} lead={lead} />
      <EntriesTable
        key={JSON.stringify([state.range, data.filtros])}
        initial={data.inicial}
        request={{ periodo: state.range, filtros: data.filtros }}
        name={`${element.archivo}-${state.range.desde}-${state.range.hasta}`}
      />
    </section>
  );
}

function InvoicesSection({ element, data, context }: { element: InvoicesElement; data: Extract<Loaded, { tipo: "facturas" }>; context: Context }) {
  const texts = textsOf(element, context);
  const { state, today } = context;
  return (
    <section aria-label={element.titulo ?? texts.title} className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6 [&>*]:min-w-0">
      <SectionTitle id={element.ancla ?? element.id} title={texts.title} lead={texts.description} />
      {element.pendientes ? (
        <InvoicesTable
          key={JSON.stringify(["p", data.filtros])}
          initial={data.inicial}
          request={{ tipo: element.clase, periodo: state.range, pendientes: true, filtros: data.filtros }}
          name={`${element.archivo}-${today}`}
        />
      ) : (
        <InvoicesTable
          key={JSON.stringify(["e", state.range, data.filtros])}
          initial={data.inicial}
          request={{ tipo: element.clase, periodo: state.range, filtros: data.filtros }}
          name={`${element.archivo}-${state.range.desde}-${state.range.hasta}`}
        />
      )}
    </section>
  );
}

function TextBlock({ element, context }: { element: TextElement; context: Context }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-5 py-4">
      <p className="max-w-[80ch] text-sm">
        {element.titulo ? <strong className="font-semibold">{element.titulo}</strong> : null}{" "}
        <span className="text-muted-foreground">{element.cuerpo}</span>
      </p>
      {element.enlace ? (
        <Button asChild variant="outline" size="sm">
          <Link href={linkTo(context, element.enlace.destino)}>{element.enlace.texto}</Link>
        </Button>
      ) : null}
    </div>
  );
}

function Decisions({ element, context }: { element: DecisionsElement; context: Context }) {
  const decisions = context.decisions.slice(0, element.maximo);
  if (!decisions.length) return null;
  return (
    <Link
      href={`${linkTo(context, element.destino)}#decisiones`}
      className="group block rounded-xl border bg-card px-5 py-4 transition-colors outline-none hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex items-center justify-between gap-4 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {element.titulo ?? "Lo más importante"}
        <span className="inline-flex items-center gap-1 font-medium tracking-normal normal-case group-hover:text-foreground">
          Ver qué decidir <ArrowRight aria-hidden className="size-3.5" />
        </span>
      </span>
      <ul className="mt-2.5 grid gap-x-8 gap-y-2 md:grid-cols-3">
        {decisions.map((decision) => {
          const { Icon, tone, label } = SEVERITY[decision.severidad];
          return (
            <li key={decision.id} className="flex items-start gap-2 text-sm font-medium">
              <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
              <span>
                <span className="sr-only">{label}: </span>
                {decision.titulo}
              </span>
            </li>
          );
        })}
      </ul>
    </Link>
  );
}

function Element({ element, data, context }: { element: ReportElement; data: Loaded; context: Context }) {
  if (data.tipo === "restringido") return null;
  switch (element.tipo) {
    case "kpi":
      return data.tipo === "kpi" ? <Kpis element={element} data={data.kpis} context={context} /> : null;
    case "grafica":
      if (element.forma === "evolucion") return data.tipo === "evolucion" ? <Trend element={element} data={data} context={context} /> : null;
      if (element.forma === "barras") return data.tipo === "filas" ? <Bars element={element} rows={data.filas} alternative={data.alternativa} context={context} /> : null;
      if (element.forma === "antiguedad") return data.tipo === "filas" ? <Aging element={element} rows={data.filas} context={context} /> : null;
      if (element.forma === "partidas") return <Lines element={element} context={context} />;
      return <Bridge element={element} context={context} />;
    case "tabla":
      if (element.fuente === "apuntes") return data.tipo === "apuntes" ? <EntriesSection element={element} data={data} context={context} /> : null;
      return data.tipo === "facturas" ? <InvoicesSection element={element} data={data} context={context} /> : null;
    case "texto":
      return <TextBlock element={element} context={context} />;
    case "decisiones":
      return <Decisions element={element} context={context} />;
    case "bi_plus": {
      const result = context.biPlus.get(element.id);
      return result ? <BiPlusBlockView element={element} result={result} slug={context.slug} /> : null;
    }
  }
}

/** Filas de la rejilla sin huecos: dos elementos que empiezan a la misma altura comparten fila. */
function gridRows(elements: ReportElement[]): Map<string, { start: number; end: number }> {
  const edges = [...new Set(elements.flatMap((el) => [el.pos.y, el.pos.y + el.pos.h]))].sort((a, b) => a - b);
  const index = new Map(edges.map((edge, position) => [edge, position + 1]));
  return new Map(
    elements.map((el) => [el.id, { start: index.get(el.pos.y) ?? 1, end: index.get(el.pos.y + el.pos.h) ?? 2 }]),
  );
}

export async function ReportView({
  report,
  path,
  tenantId,
  userId,
  pins,
  searchParams,
  layout = null,
  children,
  fallbackMeta,
}: {
  /** Quien ve el informe: queda en el registro de ejecuciones de los informes de BI+. */
  userId?: string;
  /** Claves de los elementos que el usuario tiene fijados en «Mi dashboard». Sin él no hay botón. */
  pins?: ReadonlySet<string>;
  /** Contenido propio de la página, bajo los filtros y antes de los elementos del informe. */
  children?: React.ReactNode;
  /** Sincronización y fiabilidad cuando el informe no tiene tarjetas que las traigan. */
  fallbackMeta?: { ultimaSincronizacion: string | null; fiable: boolean };
  report: ReportConfig;
  /** Disposición personal del usuario: orden y bloques ocultos. */
  layout?: Layout | null;
  /** Ruta en la que se muestra: los filtros y los clics enlazan con ella. */
  path: string;
  tenantId: string;
  searchParams: Raw;
}) {
  const today = todayInMadrid();
  const state = viewState(report, searchParams, today, await selectedCompany(tenantId));
  // Los bloques ocultos ni se piden al motor.
  const { elements, personalized } = applyLayout(report.elementos, layout);
  const needsTotals = elements.some((el) => el.tipo === "grafica" && (el.forma === "cascada" || el.forma === "partidas"));
  const needsDecisions = elements.some((el) => el.tipo === "decisiones");
  const biPlusElements = elements.filter((el): el is BiPlusElement => el.tipo === "bi_plus");

  const loaded = await attempt(
    Promise.all([
      getCompanies(tenantId),
      needsTotals
        ? getTotals(tenantId, PNL_METRICS, state).catch((error: unknown) => {
            if (isRestricted(error)) return null;
            throw error;
          })
        : Promise.resolve({} as Record<string, string | null>),
      // Las recomendaciones de caja son un extra: si fallan, el informe se muestra igual.
      needsDecisions
        ? getCashflowReport(tenantId, { periodo: state.range, empresas: state.company ? [state.company] : [] }).catch(() => null)
        : Promise.resolve(null),
      Promise.all(elements.map((element) => loadSafely(tenantId, element, state, today))),
      biPlusElements.length
        ? loadBiPlusBlocks(tenantId, biPlusElements, { desde: state.range.desde, hasta: state.range.hasta, company: state.company ?? undefined }, { slug: report.slug })
        : Promise.resolve(null),
    ]),
  );
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={filterHref(path, state)} />;
  const [companies, loadedTotals, cash, rawData, biPlus] = loaded.data;
  const biPlusBlocks = biPlus?.blocks ?? new Map<string, BlockResult>();
  if (biPlus && userId) {
    // Se anota después de responder: ni retrasa la página ni la rompe si falla.
    after(() => recordReportRun({ tenantId, userId, slug: report.slug, template: report.plantilla ?? null, scope: { desde: state.range.desde, hasta: state.range.hasta, company: state.company ?? undefined }, elements: biPlusElements, blocks: biPlus.blocks, meta: biPlus.meta }));
  }
  const totals = loadedTotals ?? {};
  // Sin la cuenta de resultados, la cascada y los gastos por partida tampoco se pueden enseñar.
  const data = rawData.map((item, index): Loaded => {
    const element = elements[index];
    const needs = element?.tipo === "grafica" && (element.forma === "cascada" || element.forma === "partidas");
    if (element?.tipo === "bi_plus") {
      const block = biPlusBlocks.get(element.id);
      return block?.bloque === "restringido" ? { tipo: "restringido", mensaje: block.mensaje } : item;
    }
    return needs && loadedTotals === null ? { tipo: "restringido", mensaje: RESTRICTED_MESSAGE } : item;
  });
  const hidden = data.filter((item) => item.tipo === "restringido").length;

  // Nombre de cada valor filtrado: sale de la gráfica de barras de esa dimensión.
  const labels: Context["labels"] = {};
  for (const key of CROSS_KEYS) {
    const value = state.cross[key];
    if (!value) continue;
    if (key === "linea") {
      labels[key] = { value: PNL_LINES[value]?.nombre ?? value, found: Boolean(PNL_LINES[value]) };
      continue;
    }
    let name: string | undefined;
    elements.forEach((element, index) => {
      const item = data[index];
      if (name || element.tipo !== "grafica" || element.forma !== "barras" || item?.tipo !== "filas") return;
      if (element.dimension === key || element.filtra === key) name = item.filas.find((row) => row.id === value)?.nombre;
    });
    labels[key] = { value: name ?? `n.º ${value}`, found: Boolean(name) };
  }
  const dependencies = Object.entries(report.filtros.dependencias) as [CrossKey, CrossKey][];
  const dependents = (key: CrossKey) => dependencies.filter(([, parent]) => parent === key).map(([child]) => child);
  const crossLabels: CrossLabel[] = LABEL_ORDER.filter((key) => labels[key]).map((key) => ({
    key,
    label: CROSS_LABELS[key],
    value: labels[key]?.value ?? "",
    also: dependents(key),
  }));

  const context: Context = { path, state, today, labels, dependents, totals, decisions: cash?.informe?.decisiones ?? [], biPlus: biPlusBlocks, slug: report.slug };
  const meta = data.find((item): item is Extract<Loaded, { tipo: "kpi" }> => item.tipo === "kpi")?.meta ?? fallbackMeta;
  const hasData =
    data.some(
      (item) =>
        (item.tipo === "kpi" && item.kpis.some((kpi) => Number(kpi.valor ?? 0) !== 0)) ||
        (item.tipo === "filas" && item.filas.length > 0) ||
        ((item.tipo === "apuntes" || item.tipo === "facturas") && item.inicial.total.filas > 0),
    ) ||
    Object.values(totals).some((value) => Number(value ?? 0) !== 0) ||
    // Un informe de BI+ siempre dice algo (contexto, cobertura o «sin diferencias»), aunque no haya cifras.
    [...biPlusBlocks.values()].some((block) => block.bloque !== "restringido" && block.bloque !== "error");
  const rows = gridRows(elements);
  const spans = personalized ? flowWidths(elements.map((element) => element.pos.w)) : [];

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <FilterBar path={path} state={state} companies={companies} crossLabels={crossLabels} />
      {children}
      {hidden > 0 && !hasData ? (
        <Alert>
          <AlertTitle>Este informe no tiene datos que puedas ver</AlertTitle>
          <AlertDescription>
            {data.find((item): item is Extract<Loaded, { tipo: "restringido" }> => item.tipo === "restringido")?.mensaje ?? RESTRICTED_MESSAGE}
          </AlertDescription>
        </Alert>
      ) : !hasData ? (
        <DashboardEmpty />
      ) : (
        <div className="grid gap-x-3 gap-y-6 lg:grid-cols-12 [&>*]:min-w-0">
          {elements.map((element, index) => {
            const row = rows.get(element.id);
            const item = data[index];
            if (!item) return null;
            return (
              <div
                key={element.id}
                // La evolución y las tablas ya llevan su ancla dentro.
                id={element.ancla && element.tipo !== "tabla" && !(element.tipo === "grafica" && element.forma === "evolucion") ? element.ancla : undefined}
                data-element={element.id}
                className="relative grid scroll-mt-52 content-start lg:[grid-column:var(--col)] lg:[grid-row:var(--row)] [&>*]:min-w-0 empty:hidden"
                style={
                  // Con disposición personal, los bloques fluyen en su orden con su ancho, sin huecos.
                  (personalized
                    ? { "--col": `span ${spans[index] ?? element.pos.w}`, "--row": "auto" }
                    : {
                        "--col": `${element.pos.x + 1} / span ${element.pos.w}`,
                        "--row": `${row?.start ?? 1} / ${row?.end ?? 2}`,
                      }) as React.CSSProperties
                }
              >
                <Element element={element} data={item} context={context} />
                {pins && item.tipo !== "restringido" && isPinnable(element) ? (
                  // En «Mi dashboard» el identificador ya es la clave; en un informe se compone con su slug.
                  <PinButton pinKey={report.slug === MY_DASHBOARD ? element.id : pinKey(report.slug, element.id)} path={path} title={elementLabel(element)} pinned={pins.has(report.slug === MY_DASHBOARD ? element.id : pinKey(report.slug, element.id))} />
                ) : null}
              </div>
            );
          })}
        </div>
      )}
      {hidden > 0 && hasData ? (
        <p className="text-[13px] text-muted-foreground">
          {hidden === 1 ? "Hay un elemento que no se muestra" : `Hay ${hidden} elementos que no se muestran`}: tu usuario solo ve
          los datos de su cartera comercial.
        </p>
      ) : null}
      <DataFooter sync={meta?.ultimaSincronizacion ? formatDateTime(meta.ultimaSincronizacion) : null} reliable={meta?.fiable ?? true} />
    </div>
  );
}
