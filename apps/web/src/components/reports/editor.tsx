"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Copy, Eye, Plus, Redo2, Save, Sparkles, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { previewDraft, proposeWithAi, saveDraft } from "@/app/(app)/ajustes/informes/editor-actions";
import { Button } from "@/components/ui/button";
import { CROSS_KEYS } from "@/lib/filters";
import { PRESETS } from "@/lib/periods";
import { ROLE_LABELS, ROLES } from "@/lib/roles";
import { CONTROL_FAMILY_LABELS } from "@/lib/bi-plus-labels";
import type { BiPlusBlock, ReportConfig, ReportElement } from "@/lib/reports/schema";
import { cn } from "@/lib/utils";

/**
 * Editor de informes. Solo cambia la configuración: no calcula ni consulta cifras. La vista
 * previa y el guardado pasan por el servidor, que valida contra el esquema y el catálogo.
 */
export type EditorCatalog = {
  metricas: { id: string; nombre: string; categoria: string; dimensiones: string[]; filtros: string[] }[];
  dimensiones: { id: string; nombre: string }[];
  lineas: { id: string; nombre: string }[];
};

const KINDS = [
  { id: "kpi", label: "Indicadores" },
  { id: "evolucion", label: "Evolución en el tiempo" },
  { id: "barras", label: "Ranking en barras" },
  { id: "antiguedad", label: "Antigüedad de saldos" },
  { id: "cascada", label: "Cuenta de resultados (cascada)" },
  { id: "partidas", label: "Gastos por partida" },
  { id: "apuntes", label: "Tabla de apuntes" },
  { id: "facturas", label: "Tabla de facturas" },
  { id: "texto", label: "Texto" },
  { id: "decisiones", label: "Recomendaciones de caja" },
  { id: "bi_contexto", label: "BI+ · Contexto y corte" },
  { id: "bi_cobertura", label: "BI+ · Cobertura de controles" },
  { id: "bi_hallazgos", label: "BI+ · Tabla de hallazgos" },
  { id: "bi_plan", label: "BI+ · Plan de mejora" },
  { id: "bi_conciliacion_fiscal", label: "BI+ · Conciliación fiscal" },
  { id: "bi_limitaciones", label: "BI+ · Limitaciones" },
  { id: "bi_narrativa", label: "BI+ · Narrativa de Claude" },
] as const;
type Kind = (typeof KINDS)[number]["id"];

const CATEGORY_LABELS: Record<string, string> = {
  resultados: "Resultados",
  tesoreria: "Tesorería",
  circulante: "Circulante",
  ventas: "Ventas",
  compras: "Compras",
  comercial: "Comercial",
};
const CROSS_LABELS: Record<string, string> = {
  linea: "Partida",
  cuenta: "Cuenta",
  contacto: "Contacto",
  cliente: "Cliente",
  proveedor: "Proveedor",
  comercial: "Comercial",
  producto: "Producto",
  categoria: "Categoría",
  "cliente:contacto": "Cliente",
  "proveedor:contacto": "Proveedor",
};
const ROW_HEIGHT = 44;
const GAP = 6;

const kindOf = (element: ReportElement): Kind =>
  element.tipo === "grafica" ? element.forma : element.tipo === "tabla" ? element.fuente : element.tipo === "bi_plus" ? (`bi_${element.bloque}` as Kind) : element.tipo;
const kindLabel = (element: ReportElement) => KINDS.find((kind) => kind.id === kindOf(element))?.label ?? element.tipo;
const isCross = (value: string) => (CROSS_KEYS as readonly string[]).includes(value);

const slugify = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

/** Elemento nuevo con valores razonables, colocado al final. */
function createElement(kind: Kind, report: ReportConfig, catalog: EditorCatalog): ReportElement {
  const taken = new Set(report.elementos.map((element) => element.id));
  let id: string = kind;
  for (let n = 2; taken.has(id); n++) id = `${kind}-${n}`;
  const y = Math.max(0, ...report.elementos.map((element) => element.pos.y + element.pos.h));
  const base = { id, aplica: [] as string[] };
  const metric = catalog.metricas.find((item) => item.id === "ingresos")?.id ?? catalog.metricas[0]?.id ?? "ingresos";
  const full = (h: number) => ({ x: 0, y, w: 12, h });
  switch (kind) {
    case "kpi":
      return { ...base, tipo: "kpi", pos: full(2), grupos: [{ metricas: [metric], aplica: [] }], destacado: false };
    case "evolucion":
      return { ...base, tipo: "grafica", forma: "evolucion", pos: full(3), titulo: "Evolución", metricas: [metric], rango: "detalle", detalle: true, sigue_partida: false };
    case "barras": {
      const ranked = catalog.metricas.find((item) => item.id === "facturacion") ?? catalog.metricas.find((item) => item.dimensiones.length > 0);
      return {
        ...base,
        tipo: "grafica",
        forma: "barras",
        pos: { x: 0, y, w: 6, h: 3 },
        titulo: "Ranking",
        metrica: ranked?.id ?? metric,
        metrica_de_partida: false,
        dimension: ranked?.dimensiones.includes("cliente") ? "cliente" : (ranked?.dimensiones[0] ?? "empresa"),
        limite: 10,
        limpia: [],
        columna: "Concepto",
        columna_valor: "Importe",
        total: "Sobre lo mostrado",
        vacio: "No hay datos en el periodo.",
      };
    }
    case "antiguedad":
      return {
        ...base,
        tipo: "grafica",
        forma: "antiguedad",
        pos: { x: 0, y, w: 6, h: 2 },
        titulo: "Antigüedad de lo pendiente",
        metrica: catalog.metricas.find((item) => item.dimensiones.includes("antiguedad"))?.id ?? "pendiente_cobro",
        vacio: "No hay saldos pendientes.",
      };
    case "cascada":
      return { ...base, tipo: "grafica", forma: "cascada", pos: full(3), titulo: "De los ingresos al resultado" };
    case "partidas":
      return { ...base, tipo: "grafica", forma: "partidas", pos: { x: 0, y, w: 6, h: 3 }, titulo: "En qué se va el dinero", total: "Sobre el gasto total", vacio: "No hay gastos contabilizados en el periodo." };
    case "apuntes":
      return { ...base, tipo: "tabla", fuente: "apuntes", pos: full(4), titulo: "Apuntes", lineas: ["ingresos"], describe_filtros: false, archivo: "apuntes" };
    case "facturas":
      return { ...base, tipo: "tabla", fuente: "facturas", pos: full(4), titulo: "Facturas", clase: "venta", pendientes: false, archivo: "facturas" };
    case "texto":
      return { ...base, tipo: "texto", pos: full(1), titulo: "Nota.", cuerpo: "Escribe aquí el texto." };
    case "decisiones":
      return { ...base, tipo: "decisiones", pos: full(1), maximo: 3, destino: "/informes/flujo-de-caja-libre" };
    case "bi_contexto":
    case "bi_cobertura":
    case "bi_hallazgos":
    case "bi_plan":
    case "bi_conciliacion_fiscal":
    case "bi_limitaciones":
    case "bi_narrativa":
      return { ...base, tipo: "bi_plus", bloque: kind.slice(3) as BiPlusBlock, pos: full(1), familias: [], limite: 25, solo_abiertos: true };
  }
}

const overlaps = (a: ReportElement, b: ReportElement) =>
  a.pos.x < b.pos.x + b.pos.w && b.pos.x < a.pos.x + a.pos.w && a.pos.y < b.pos.y + b.pos.h && b.pos.y < a.pos.y + a.pos.h;

/** Tras mover o cambiar el tamaño de un elemento, baja los que pisa para que nada se solape. */
function settle(elements: ReportElement[], movedId: string): ReportElement[] {
  const result = elements.map((element) => ({ ...element, pos: { ...element.pos } })) as ReportElement[];
  const fixed = new Set([movedId]);
  for (let guard = 0; guard < 200; guard++) {
    let changed = false;
    for (const element of [...result].sort((a, b) => a.pos.y - b.pos.y)) {
      if (fixed.has(element.id)) continue;
      const blocker = result.find((other) => fixed.has(other.id) && overlaps(element, other));
      if (blocker) {
        element.pos.y = blocker.pos.y + blocker.pos.h;
        changed = true;
      }
    }
    // El que queda más arriba de los no fijados ya no se mueve: los demás se apoyan en él.
    const next = result.filter((element) => !fixed.has(element.id)).sort((a, b) => a.pos.y - b.pos.y || a.pos.x - b.pos.x)[0];
    if (next) fixed.add(next.id);
    if (!next && !changed) break;
  }
  return result;
}

const fieldClass =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-[13px] font-medium">
      {label}
      {children}
      {hint ? <span className="font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function Checks({ legend, options, value, onChange }: { legend: string; options: { id: string; label: string }[]; value: string[]; onChange: (next: string[]) => void }) {
  if (!options.length) return null;
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-[13px] font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {options.map((option) => (
          <label key={option.id} className="inline-flex items-center gap-1.5 text-[13px]">
            <input
              type="checkbox"
              checked={value.includes(option.id)}
              onChange={(event) => onChange(event.target.checked ? [...value, option.id] : value.filter((item) => item !== option.id))}
              className="size-4 accent-[var(--primary)]"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function MetricSelect({ catalog, value, onChange, only }: { catalog: EditorCatalog; value: string; onChange: (id: string) => void; only?: (metric: EditorCatalog["metricas"][number]) => boolean }) {
  const metrics = catalog.metricas.filter((metric) => !only || only(metric) || metric.id === value);
  const categories = [...new Set(metrics.map((metric) => metric.categoria))];
  return (
    <select value={value} onChange={(event) => onChange(event.target.value)} className={fieldClass}>
      {categories.map((category) => (
        <optgroup key={category} label={CATEGORY_LABELS[category] ?? category}>
          {metrics
            .filter((metric) => metric.categoria === category)
            .map((metric) => (
              <option key={metric.id} value={metric.id}>
                {metric.nombre}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );
}

/** Lista de métricas con añadir y quitar, en el orden en que se muestran. */
function MetricList({ catalog, value, onChange, max }: { catalog: EditorCatalog; value: string[]; onChange: (next: string[]) => void; max: number }) {
  const unused = catalog.metricas.find((metric) => !value.includes(metric.id));
  return (
    <div className="grid gap-1.5">
      {value.map((id, index) => (
        <div key={`${id}-${index}`} className="flex gap-1.5">
          <MetricSelect catalog={catalog} value={id} onChange={(next) => onChange(value.map((item, i) => (i === index ? next : item)))} />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-9 shrink-0 px-2"
            disabled={value.length <= 1}
            onClick={() => onChange(value.filter((_, i) => i !== index))}
            title="Quitar esta métrica"
          >
            <Trash2 aria-hidden className="size-3.5" />
            <span className="sr-only">Quitar métrica</span>
          </Button>
        </div>
      ))}
      {value.length < max && unused ? (
        <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => onChange([...value, unused.id])}>
          <Plus aria-hidden className="size-3.5" />
          Añadir métrica
        </Button>
      ) : null}
    </div>
  );
}

/** Filtros cruzados que admiten todas las métricas indicadas. */
function crossOptions(catalog: EditorCatalog, metrics: string[]): { id: string; label: string }[] {
  const lists = metrics.map((id) => catalog.metricas.find((metric) => metric.id === id)?.filtros ?? []);
  return CROSS_KEYS.filter((key) => lists.length > 0 && lists.every((list) => list.includes(key))).map((key) => ({ id: key, label: CROSS_LABELS[key] ?? key }));
}

function Properties({ element, catalog, change }: { element: ReportElement; catalog: EditorCatalog; change: (patch: Partial<ReportElement>) => void }) {
  // `change` acepta campos de cualquier tipo de elemento; el servidor valida el resultado.
  const set = (patch: Record<string, unknown>) => change(patch as Partial<ReportElement>);
  const kind = kindOf(element);
  return (
    <div className="grid gap-3">
      {kind !== "kpi" && kind !== "decisiones" ? (
        <Field label="Título">
          <input value={element.titulo ?? ""} maxLength={120} onChange={(event) => set({ titulo: event.target.value || undefined })} className={fieldClass} />
        </Field>
      ) : null}
      {kind !== "kpi" && kind !== "decisiones" && kind !== "texto" ? (
        <Field label="Descripción" hint="Una frase que diga cómo leerlo.">
          <textarea
            value={element.descripcion ?? ""}
            maxLength={400}
            rows={2}
            onChange={(event) => set({ descripcion: event.target.value || undefined })}
            className={cn(fieldClass, "h-auto py-2")}
          />
        </Field>
      ) : null}

      {element.tipo === "kpi" ? (
        <>
          {element.grupos.map((group, index) => (
            <div key={index} className="grid gap-2 rounded-lg border p-3">
              <p className="text-[13px] font-medium">Tarjetas{element.grupos.length > 1 ? ` · grupo ${index + 1}` : ""}</p>
              <MetricList
                catalog={catalog}
                value={group.metricas}
                max={12}
                onChange={(metricas) => set({ grupos: element.grupos.map((item, i) => (i === index ? { ...item, metricas } : item)) })}
              />
              <Checks
                legend="Le afectan los filtros de"
                options={crossOptions(catalog, group.metricas)}
                value={group.aplica}
                onChange={(aplica) => set({ grupos: element.grupos.map((item, i) => (i === index ? { ...item, aplica } : item)) })}
              />
            </div>
          ))}
          <label className="inline-flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={element.destacado} onChange={(event) => set({ destacado: event.target.checked })} className="size-4 accent-[var(--primary)]" />
            Destacar la primera tarjeta
          </label>
        </>
      ) : null}

      {element.tipo === "grafica" && element.forma === "evolucion" ? (
        <>
          <Field label="Métricas" hint="Hasta cuatro líneas.">
            <MetricList catalog={catalog} value={element.metricas} max={4} onChange={(metricas) => set({ metricas })} />
          </Field>
          <Field label="Periodo que dibuja">
            <select value={element.rango} onChange={(event) => set({ rango: event.target.value })} className={fieldClass}>
              <option value="detalle">El del filtro, con selector de mes, trimestre y año</option>
              <option value="12m">Siempre los últimos doce meses</option>
            </select>
          </Field>
          <label className="inline-flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={element.detalle} onChange={(event) => set({ detalle: event.target.checked })} className="size-4 accent-[var(--primary)]" />
            Un clic en un periodo profundiza en él
          </label>
          <Checks legend="Le afectan los filtros de" options={crossOptions(catalog, element.metricas)} value={element.aplica} onChange={(aplica) => set({ aplica })} />
        </>
      ) : null}

      {element.tipo === "grafica" && element.forma === "barras" && element.metrica ? (
        <>
          <Field label="Métrica">
            <MetricSelect
              catalog={catalog}
              value={element.metrica}
              only={(metric) => metric.dimensiones.length > 0}
              onChange={(metrica) => {
                const dims = catalog.metricas.find((metric) => metric.id === metrica)?.dimensiones ?? [];
                const dimension = dims.includes(element.dimension) ? element.dimension : (dims[0] ?? element.dimension);
                set({ metrica, dimension, filtra: dimension === element.dimension ? element.filtra : undefined, aplica: [] });
              }}
            />
          </Field>
          <Field label="Repartida por">
            <select
              value={element.dimension}
              onChange={(event) => set({ dimension: event.target.value, filtra: element.filtra ? (isCross(event.target.value) ? event.target.value : undefined) : undefined })}
              className={fieldClass}
            >
              {(catalog.metricas.find((metric) => metric.id === element.metrica)?.dimensiones ?? [])
                .filter((id) => id !== "antiguedad")
                .map((id) => (
                  <option key={id} value={id}>
                    {catalog.dimensiones.find((dimension) => dimension.id === id)?.nombre ?? id}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="Barras que se muestran">
            <input type="number" min={1} max={50} value={element.limite} onChange={(event) => set({ limite: Math.min(50, Math.max(1, Number(event.target.value) || 1)) })} className={cn(fieldClass, "tabular w-24")} />
          </Field>
          {isCross(element.dimension) ? (
            <label className="inline-flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={element.filtra === element.dimension}
                onChange={(event) => set({ filtra: event.target.checked ? element.dimension : undefined })}
                className="size-4 accent-[var(--primary)]"
              />
              Un clic en una barra filtra el informe por ella
            </label>
          ) : null}
          <Field label="Cabecera de la primera columna en la tabla">
            <input value={element.columna} maxLength={120} onChange={(event) => set({ columna: event.target.value })} className={fieldClass} />
          </Field>
          <Checks
            legend="Le afectan los filtros de"
            options={crossOptions(catalog, [element.metrica]).filter((option) => option.id !== element.filtra)}
            value={element.aplica}
            onChange={(aplica) => set({ aplica })}
          />
        </>
      ) : null}

      {element.tipo === "grafica" && element.forma === "antiguedad" ? (
        <>
          <Field label="Saldo">
            <MetricSelect catalog={catalog} value={element.metrica} only={(metric) => metric.dimensiones.includes("antiguedad")} onChange={(metrica) => set({ metrica, aplica: [] })} />
          </Field>
          <Checks legend="Le afectan los filtros de" options={crossOptions(catalog, [element.metrica])} value={element.aplica} onChange={(aplica) => set({ aplica })} />
        </>
      ) : null}

      {element.tipo === "tabla" && element.fuente === "apuntes" ? (
        <>
          <Checks legend="Líneas de informe cuyos apuntes se listan" options={catalog.lineas.map((line) => ({ id: line.id, label: line.nombre }))} value={element.lineas} onChange={(lineas) => set({ lineas: lineas.length ? lineas : element.lineas })} />
          <Checks legend="Le afectan los filtros de" options={[{ id: "linea", label: "Partida" }, { id: "cuenta", label: "Cuenta" }]} value={element.aplica} onChange={(aplica) => set({ aplica })} />
        </>
      ) : null}

      {element.tipo === "tabla" && element.fuente === "facturas" ? (
        <>
          <Field label="Facturas de">
            <select value={element.clase} onChange={(event) => set({ clase: event.target.value, aplica: [] })} className={fieldClass}>
              <option value="venta">Venta (clientes)</option>
              <option value="compra">Compra (proveedores)</option>
            </select>
          </Field>
          <label className="inline-flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={element.pendientes} onChange={(event) => set({ pendientes: event.target.checked })} className="size-4 accent-[var(--primary)]" />
            Solo las que tienen saldo pendiente hoy
          </label>
          <Checks
            legend="Le afectan los filtros de"
            options={[element.clase === "venta" ? { id: "cliente:contacto", label: "Cliente" } : { id: "proveedor:contacto", label: "Proveedor" }]}
            value={element.aplica}
            onChange={(aplica) => set({ aplica })}
          />
        </>
      ) : null}

      {element.tipo === "texto" ? (
        <Field label="Texto">
          <textarea value={element.cuerpo} maxLength={2000} rows={4} onChange={(event) => set({ cuerpo: event.target.value })} className={cn(fieldClass, "h-auto py-2")} />
        </Field>
      ) : null}

      {element.tipo === "bi_plus" ? (
        <>
          {element.bloque === "cobertura" || element.bloque === "hallazgos" ? (
            <fieldset className="grid gap-1.5">
              <legend className="text-[13px] font-medium">Familias de controles</legend>
              <p className="text-xs text-muted-foreground">Sin marcar ninguna, se incluyen todas.</p>
              {Object.entries(CONTROL_FAMILY_LABELS).map(([id, label]) => (
                <label key={id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={element.familias.includes(id)}
                    onChange={(event) => set({ familias: event.target.checked ? [...element.familias, id] : element.familias.filter((item) => item !== id) })}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          ) : null}
          {element.bloque === "hallazgos" ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={element.solo_abiertos} onChange={(event) => set({ solo_abiertos: event.target.checked })} />
              Solo los pendientes de resolver
            </label>
          ) : null}
          {element.bloque === "hallazgos" || element.bloque === "plan" ? (
            <Field label="Filas como máximo">
              <input type="number" min={1} max={100} value={element.limite} onChange={(event) => set({ limite: Math.min(100, Math.max(1, Number(event.target.value) || 1)) })} className={cn(fieldClass, "tabular w-24")} />
            </Field>
          ) : null}
        </>
      ) : null}

      {element.tipo === "decisiones" ? (
        <Field label="Cuántas recomendaciones">
          <input type="number" min={1} max={6} value={element.maximo} onChange={(event) => set({ maximo: Math.min(6, Math.max(1, Number(event.target.value) || 1)) })} className={cn(fieldClass, "tabular w-24")} />
        </Field>
      ) : null}
    </div>
  );
}

type History = { past: ReportConfig[]; present: ReportConfig; future: ReportConfig[] };
type Notice = { ok: boolean; message: string; errores?: string[]; href?: string } | null;

/** Enlace al informe guardado: las páginas de partida tienen su propia ruta. */
const reportHref = (slug: string) =>
  ["resumen", "resultados", "tesoreria", "clientes", "ventas", "compras"].includes(slug) ? `/${slug}` : `/informes/${slug}`;

export function ReportEditor({
  initial,
  isNew,
  catalog,
  savedVersion,
}: {
  initial: ReportConfig;
  isNew: boolean;
  catalog: EditorCatalog;
  /** Versión recién guardada al crear el informe: el aviso sobrevive al cambio de página. */
  savedVersion?: number;
}) {
  const router = useRouter();
  const [history, setHistory] = useState<History>({ past: [], present: initial, future: [] });
  const [saved, setSaved] = useState(initial);
  const [selected, setSelected] = useState<string | null>(initial.elementos[0]?.id ?? null);
  const [slugTouched, setSlugTouched] = useState(!isNew);
  const [kind, setKind] = useState<Kind>("barras");
  const [note, setNote] = useState("");
  const [notice, setNotice] = useState<Notice>(
    savedVersion ? { ok: true, message: `Guardado como versión ${savedVersion}.`, href: reportHref(initial.slug) } : null,
  );
  const [preview, setPreview] = useState<number | null>(null);
  const [wish, setWish] = useState("");
  const [aiNote, setAiNote] = useState<{ ok: boolean; message: string; errores?: string[] } | null>(null);
  const [thinking, startThinking] = useTransition();
  const [saving, startSaving] = useTransition();
  const [previewing, startPreview] = useTransition();
  const canvas = useRef<HTMLDivElement>(null);
  const report = history.present;
  const dirty = report !== saved;
  const element = report.elementos.find((item) => item.id === selected) ?? null;

  /** Cambia el borrador. `record: false` no añade un paso de deshacer (se usa al arrastrar). */
  const apply = (next: ReportConfig, record = true) =>
    setHistory((current) => (record ? { past: [...current.past.slice(-99), current.present], present: next, future: [] } : { ...current, present: next }));
  const undo = () =>
    setHistory((current) => {
      const previous = current.past.at(-1);
      return previous ? { past: current.past.slice(0, -1), present: previous, future: [current.present, ...current.future] } : current;
    });
  const redo = () =>
    setHistory((current) => {
      const [next, ...rest] = current.future;
      return next ? { past: [...current.past, current.present], present: next, future: rest } : current;
    });

  const patchElement = (id: string, patch: Partial<ReportElement>, record = true) =>
    apply({ ...report, elementos: report.elementos.map((item) => (item.id === id ? ({ ...item, ...patch } as ReportElement) : item)) }, record);
  const place = (id: string, pos: ReportElement["pos"], record = true) => {
    const bounded = {
      w: Math.min(12, Math.max(1, pos.w)),
      h: Math.min(12, Math.max(1, pos.h)),
      x: 0,
      y: Math.max(0, pos.y),
    };
    bounded.x = Math.min(12 - bounded.w, Math.max(0, pos.x));
    const moved = report.elementos.map((item) => (item.id === id ? ({ ...item, pos: bounded } as ReportElement) : item));
    apply({ ...report, elementos: settle(moved, id) }, record);
  };

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Arrastrar un bloque lo mueve; arrastrar su esquina cambia el tamaño. Encaja en la rejilla. */
  const drag = (event: React.PointerEvent, target: ReportElement, mode: "move" | "resize") => {
    const node = canvas.current;
    if (!node || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setSelected(target.id);
    const column = (node.clientWidth - GAP * 11) / 12 + GAP;
    const row = ROW_HEIGHT + GAP;
    const start = { x: event.clientX, y: event.clientY, pos: target.pos };
    let first = true;
    const move = (moveEvent: PointerEvent) => {
      const dx = Math.round((moveEvent.clientX - start.x) / column);
      const dy = Math.round((moveEvent.clientY - start.y) / row);
      if (!dx && !dy && first) return;
      const pos = mode === "move" ? { ...start.pos, x: start.pos.x + dx, y: start.pos.y + dy } : { ...start.pos, w: start.pos.w + dx, h: start.pos.h + dy };
      // El primer movimiento guarda un paso de deshacer; los siguientes lo van sustituyendo.
      place(target.id, pos, first);
      first = false;
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop);
  };

  const add = () => {
    const created = createElement(kind, report, catalog);
    apply({ ...report, elementos: [...report.elementos, created] });
    setSelected(created.id);
  };
  const remove = (id: string) => {
    if (report.elementos.length <= 1) return;
    apply({ ...report, elementos: report.elementos.filter((item) => item.id !== id) });
    setSelected(report.elementos.find((item) => item.id !== id)?.id ?? null);
  };
  const duplicate = (source: ReportElement) => {
    const taken = new Set(report.elementos.map((item) => item.id));
    let id = `${source.id}-copia`.slice(0, 60);
    for (let n = 2; taken.has(id); n++) id = `${source.id}-copia-${n}`.slice(0, 60);
    const y = Math.max(0, ...report.elementos.map((item) => item.pos.y + item.pos.h));
    const copy = { ...source, id, ancla: undefined, pos: { ...source.pos, y } } as ReportElement;
    apply({ ...report, elementos: [...report.elementos, copy] });
    setSelected(id);
  };

  const save = () =>
    startSaving(async () => {
      const result = await saveDraft(report, note, isNew);
      if (!result.ok) {
        setNotice({ ok: false, message: result.message, errores: result.errores });
        return;
      }
      setSaved(report);
      setNote("");
      setNotice({ ok: true, message: `Guardado como versión ${result.version}.`, href: reportHref(result.slug) });
      // Un informe nuevo pasa a su página de edición; el aviso viaja con ella.
      if (isNew) router.replace(`/ajustes/informes/${result.slug}?guardado=${result.version}`);
    });
  const showPreview = () =>
    startPreview(async () => {
      const result = await previewDraft(report);
      if (result.ok) {
        setPreview(result.clave);
        setNotice(null);
      } else {
        setPreview(null);
        setNotice({ ok: false, message: result.message, errores: result.errores });
      }
    });

  /** Carga en el editor el informe que propone la IA. Queda como borrador: se puede deshacer. */
  const askAi = () =>
    startThinking(async () => {
      setAiNote(null);
      const result = await proposeWithAi(wish);
      if (!result.ok) {
        setAiNote({ ok: false, message: result.message, errores: result.errores });
        return;
      }
      apply(result.config);
      setSlugTouched(true);
      setSelected(result.config.elementos[0]?.id ?? null);
      setAiNote({ ok: true, message: result.explicacion || "Informe propuesto. Revísalo y guarda si te sirve." });
      const shown = await previewDraft(result.config);
      if (shown.ok) setPreview(shown.clave);
    });

  const rows = Math.max(4, ...report.elementos.map((item) => item.pos.y + item.pos.h)) + 2;
  return (
    <div className="grid gap-5 [&>*]:min-w-0">
      <div className="material sticky top-14 z-20 -mx-4 flex flex-wrap items-center gap-2 border-b px-4 py-3 lg:-mx-8 lg:px-8">
        <Button type="button" size="sm" variant="outline" onClick={undo} disabled={!history.past.length}>
          <Undo2 aria-hidden className="size-3.5" />
          Deshacer
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={redo} disabled={!history.future.length}>
          <Redo2 aria-hidden className="size-3.5" />
          Rehacer
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={showPreview} disabled={previewing}>
          <Eye aria-hidden className="size-3.5" />
          {previewing ? "Calculando…" : "Vista previa"}
        </Button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={200}
            placeholder="Qué has cambiado (opcional)"
            aria-label="Nota de esta versión"
            className={cn(fieldClass, "w-56")}
          />
          <Button type="button" size="sm" onClick={save} disabled={saving || (!dirty && !isNew)}>
            <Save aria-hidden className="size-3.5" />
            {saving ? "Guardando…" : "Guardar"}
          </Button>
        </div>
        <p role="status" className={cn("w-full text-[13px]", notice?.ok === false ? "text-destructive" : "text-muted-foreground")}>
          {notice ? (
            <>
              <span className="font-medium">{notice.message}</span>{" "}
              {notice.href ? (
                <Link href={notice.href} className="font-medium text-primary underline-offset-4 hover:underline">
                  Ver el informe
                </Link>
              ) : null}
            </>
          ) : dirty ? (
            "Hay cambios sin guardar."
          ) : (
            "Sin cambios pendientes."
          )}
        </p>
        {notice?.errores?.length ? (
          <ul className="w-full list-disc pl-5 text-[13px] text-destructive">
            {notice.errores.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : null}
      </div>

      {isNew ? (
        <section aria-labelledby="con-ia" className="grid gap-3 rounded-xl border bg-card p-5">
          <div>
            <h2 id="con-ia" className="flex items-center gap-2 text-base font-semibold tracking-tight">
              <Sparkles aria-hidden className="size-4" />
              Crear con IA
            </h2>
            <p className="mt-1 max-w-[75ch] text-[13px] text-muted-foreground">
              Describe lo que quieres ver y la IA propone el informe con métricas del catálogo. No lo guarda: lo carga aquí
              para que lo revises, lo ajustes y decidas.
            </p>
          </div>
          <textarea
            value={wish}
            onChange={(event) => setWish(event.target.value)}
            maxLength={1000}
            rows={3}
            aria-label="Descripción del informe"
            placeholder="Por ejemplo: quiero ver el margen por comercial y familia, con los diez peores clientes en cobro."
            className={cn(fieldClass, "h-auto py-2")}
          />
          <div className="flex flex-wrap items-start gap-3">
            <Button type="button" size="sm" onClick={askAi} disabled={thinking || wish.trim().length < 10}>
              <Sparkles aria-hidden className="size-3.5" />
              {thinking ? "Preparando el informe…" : "Proponer informe"}
            </Button>
            {aiNote ? (
              <div role="status" className={cn("min-w-0 flex-1 text-[13px]", aiNote.ok ? "text-muted-foreground" : "text-destructive")}>
                <p className={aiNote.ok ? undefined : "font-medium"}>{aiNote.message}</p>
                {aiNote.errores?.length ? (
                  <ul className="mt-1 list-disc pl-4">
                    {aiNote.errores.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section aria-label="Datos del informe" className="grid gap-3 rounded-xl border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Título">
          <input
            value={report.titulo}
            maxLength={120}
            onChange={(event) => apply({ ...report, titulo: event.target.value, slug: slugTouched ? report.slug : slugify(event.target.value) || report.slug })}
            className={fieldClass}
          />
        </Field>
        <Field label="Identificador" hint={isNew ? "Va en la dirección del informe. No se puede cambiar después." : "No se puede cambiar."}>
          <input
            value={report.slug}
            disabled={!isNew}
            maxLength={60}
            onChange={(event) => {
              setSlugTouched(true);
              apply({ ...report, slug: slugify(event.target.value) });
            }}
            className={cn(fieldClass, "tabular disabled:opacity-60")}
          />
        </Field>
        <Field label="Quién puede verlo">
          <select value={report.acceso} onChange={(event) => apply({ ...report, acceso: event.target.value as ReportConfig["acceso"] })} className={fieldClass}>
            {[...ROLES].reverse().map((role) => (
              <option key={role} value={role}>
                {role === "lector" ? "Todos los usuarios" : `Solo ${ROLE_LABELS[role].toLowerCase()} o superior`}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Periodo al abrirlo">
          <select value={report.filtros.periodo} onChange={(event) => apply({ ...report, filtros: { ...report.filtros, periodo: event.target.value } })} className={fieldClass}>
            {PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="sm:col-span-2 lg:col-span-4">
          <Field label="Entradilla" hint="Una o dos frases bajo el título.">
            <input value={report.descripcion} maxLength={400} onChange={(event) => apply({ ...report, descripcion: event.target.value })} className={fieldClass} />
          </Field>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] [&>*]:min-w-0">
        <section aria-label="Distribución" className="rounded-xl border bg-card p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold tracking-tight">Distribución</h2>
              <p className="mt-1 text-[13px] text-muted-foreground">Arrastra un bloque para moverlo y su esquina para cambiar el tamaño. Rejilla de 12 columnas.</p>
            </div>
            <div className="flex items-center gap-2">
              <select value={kind} onChange={(event) => setKind(event.target.value as Kind)} aria-label="Tipo de elemento" className={cn(fieldClass, "w-56")}>
                {KINDS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <Button type="button" size="sm" onClick={add} disabled={report.elementos.length >= 40}>
                <Plus aria-hidden className="size-3.5" />
                Añadir
              </Button>
            </div>
          </div>
          <div
            ref={canvas}
            className="mt-4 grid touch-none rounded-lg bg-muted/40 p-0 select-none"
            style={{ gridTemplateColumns: "repeat(12, minmax(0, 1fr))", gridAutoRows: ROW_HEIGHT, gap: GAP, minHeight: rows * (ROW_HEIGHT + GAP) }}
          >
            {report.elementos.map((item) => (
              <div
                key={item.id}
                role="button"
                tabIndex={0}
                aria-pressed={selected === item.id}
                aria-label={`${kindLabel(item)}: ${item.titulo ?? item.id}`}
                data-block={item.id}
                onPointerDown={(event) => drag(event, item, "move")}
                onClick={() => setSelected(item.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") setSelected(item.id);
                }}
                className={cn(
                  "relative cursor-grab overflow-hidden rounded-md border bg-card px-2.5 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing",
                  selected === item.id ? "border-primary ring-2 ring-primary/30" : "hover:border-ring/60",
                )}
                style={{ gridColumn: `${item.pos.x + 1} / span ${item.pos.w}`, gridRow: `${item.pos.y + 1} / span ${item.pos.h}` }}
              >
                <span className="block truncate text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{kindLabel(item)}</span>
                <span className="block truncate text-[13px] font-medium">{item.titulo ?? (item.tipo === "kpi" ? `${item.grupos.reduce((sum, group) => sum + group.metricas.length, 0)} tarjetas` : item.id)}</span>
                <span
                  aria-hidden
                  onPointerDown={(event) => drag(event, item, "resize")}
                  className="absolute right-0 bottom-0 size-4 cursor-nwse-resize rounded-tl bg-border hover:bg-primary/60"
                />
              </div>
            ))}
          </div>
        </section>

        <section aria-label="Elemento seleccionado" className="rounded-xl border bg-card p-5">
          {element ? (
            <div className="grid gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold tracking-tight">{kindLabel(element)}</h2>
                  <p className="tabular mt-0.5 text-[13px] text-muted-foreground">
                    Columna {element.pos.x + 1}, fila {element.pos.y + 1} · {element.pos.w} de ancho por {element.pos.h} de alto
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <Button type="button" size="sm" variant="outline" onClick={() => duplicate(element)} title="Duplicar este elemento">
                    <Copy aria-hidden className="size-3.5" />
                    <span className="sr-only">Duplicar</span>
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => remove(element.id)} disabled={report.elementos.length <= 1} title="Quitar este elemento">
                    <Trash2 aria-hidden className="size-3.5" />
                    <span className="sr-only">Quitar</span>
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
                <span className="inline-flex items-center gap-1">
                  Mover
                  {(
                    [
                      ["izquierda", ArrowLeft, { x: -1 }],
                      ["arriba", ArrowUp, { y: -1 }],
                      ["abajo", ArrowDown, { y: 1 }],
                      ["derecha", ArrowRight, { x: 1 }],
                    ] as const
                  ).map(([name, Icon, delta]) => (
                    <Button
                      key={name}
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 px-2"
                      onClick={() => place(element.id, { ...element.pos, x: element.pos.x + ("x" in delta ? delta.x : 0), y: element.pos.y + ("y" in delta ? delta.y : 0) })}
                    >
                      <Icon aria-hidden className="size-3.5" />
                      <span className="sr-only">Mover a la {name}</span>
                    </Button>
                  ))}
                </span>
                {(
                  [
                    ["Ancho", "w"],
                    ["Alto", "h"],
                  ] as const
                ).map(([label, key]) => (
                  <label key={key} className="inline-flex items-center gap-1.5">
                    {label}
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={element.pos[key]}
                      onChange={(event) => place(element.id, { ...element.pos, [key]: Number(event.target.value) || 1 })}
                      className={cn(fieldClass, "tabular h-8 w-16")}
                    />
                  </label>
                ))}
              </div>
              <Properties element={element} catalog={catalog} change={(patch) => patchElement(element.id, patch)} />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Elige un bloque de la distribución para editarlo.</p>
          )}
        </section>
      </div>

      {preview ? (
        <section aria-label="Vista previa" className="grid gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Vista previa con datos reales</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Así se verá al guardar, con sus filtros y sus clics. Pulsa «Vista previa» de nuevo tras cada cambio.
            </p>
          </div>
          <iframe
            key={preview}
            src={`/vista-previa-informe?b=${preview}`}
            title="Vista previa del informe"
            className="h-[56rem] w-full rounded-xl border border-dashed bg-background"
          />
        </section>
      ) : null}
    </div>
  );
}
