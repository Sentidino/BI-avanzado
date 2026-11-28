import "server-only";

import { createHash } from "node:crypto";

import { getAuditSettings, getControlCatalog, getFiscalSummary, getLatestRun, getPlan, listFindings } from "@/lib/bi-plus";
import type { ControlCatalog, FindingList, FiscalSummary, ImprovementPlan } from "@/lib/bi-plus-schema";
import { EngineError } from "@/lib/engine";

import { buildNarrativePayload } from "./narrative-check";
import { latestNarrative, type SavedNarrative } from "./narrative-store";
import type { BiPlusElement } from "./schema";

/**
 * Datos de los bloques de BI+ de un informe. Todo sale del motor por las mismas funciones que
 * usan las pantallas de BI+, que ya exigen el módulo en servidor: un usuario sin BI+ recibe
 * «restringido» y el bloque no se pinta. Aquí no se calcula ninguna cifra.
 */
export type Scope = { desde: string; hasta: string; company?: number };

export type Coverage = {
  /** Controles del alcance del bloque (todas las familias si no se indica ninguna). */
  total: number;
  implementados: number;
  ejecutados: number;
  conformes: number;
  incidencias: number;
  revision: number;
  no_probado: number;
  no_aplica: number;
  /** Controles del alcance sin resultado en la última revisión: no se han ejecutado. */
  sin_resultado: number;
  /** false cuando todavía no hay ninguna revisión. */
  hay_revision: boolean;
  reglas: { regla: string; nombre: string; familia: string; estado: string; excepciones: number; motivo: string | null }[];
};

export type BiPlusData =
  | {
      bloque: "contexto";
      corte: string | null;
      sincronizacion: number | null;
      version_catalogo: number | null;
      version_reglas: string | null;
      ejecucion: number | null;
      cuadre_correcto: boolean;
      materialidad: string;
      marco: string;
      periodo: { desde: string; hasta: string };
      empresa: number | null;
    }
  | { bloque: "cobertura"; familias: string[]; cobertura: Coverage }
  | { bloque: "hallazgos"; familias: string[]; solo_abiertos: boolean; total: number; hallazgos: FindingList["hallazgos"]; cobertura: Coverage }
  | { bloque: "plan"; acciones: ImprovementPlan["acciones"]; total: number; cartera: ImprovementPlan["cartera"] }
  | { bloque: "conciliacion_fiscal"; ejercicio: number; empresa: string | null; controles: FiscalSummary["controles"]; faltan: FiscalSummary["faltan"] }
  | { bloque: "limitaciones"; avisos: string[]; sin_resultado: { regla: string; nombre: string; motivo: string | null }[] }
  | {
      bloque: "narrativa";
      /** Hay resultados de BI+ sobre los que redactar (algo más que el contexto). */
      hay_contenido: boolean;
      guardada: SavedNarrative | null;
      /** Los datos han cambiado desde que se redactó: no es la narrativa actual. */
      desfasada: boolean;
      huella: string;
      alcance: Scope;
    };

export type BlockResult = BiPlusData | { bloque: "restringido"; mensaje: string } | { bloque: "error"; mensaje: string };

const OPEN_STATES = ["abierto", "en_revision", "confirmado", "accion_pendiente", "pendiente_verificacion"];
const FIXED_NOTICES = [
  "Un control sin resultado no significa que no haya diferencias: significa que no se ha ejecutado.",
  "Las cifras son las de la última sincronización con Odoo (el corte indicado); nada se lee de Odoo en vivo.",
  "Los hallazgos son indicios que hay que revisar, no conclusiones de auditoría.",
];

/** Reglas de las familias pedidas; con ninguna, todas. */
function inScope(catalog: ControlCatalog, families: string[]) {
  return catalog.controles.filter((control) => families.length === 0 || families.includes(control.familia));
}

function coverageOf(catalog: ControlCatalog, run: Awaited<ReturnType<typeof getLatestRun>>["ejecucion"], families: string[]): Coverage {
  const controls = inScope(catalog, families);
  const byId = new Map(controls.map((control) => [control.id, control]));
  const results = (run?.resultados ?? []).filter((result) => byId.has(result.regla));
  const count = (state: string) => results.filter((result) => result.estado === state).length;
  return {
    total: controls.length,
    implementados: controls.filter((control) => control.estado === "implementado").length,
    ejecutados: results.length,
    conformes: count("conforme"),
    incidencias: count("incidencia"),
    revision: count("revision"),
    no_probado: count("no_probado"),
    no_aplica: count("no_aplica"),
    sin_resultado: Math.max(0, controls.length - results.length),
    hay_revision: run !== null,
    reglas: results.map((result) => ({
      regla: result.regla,
      nombre: result.nombre,
      familia: byId.get(result.regla)?.familia ?? "",
      estado: result.estado,
      excepciones: result.excepciones,
      motivo: result.motivo,
    })),
  };
}

const restricted = (error: unknown) => error instanceof EngineError && error.kind === "restricted";

/** Carga los bloques pedidos. Un fallo en uno no tumba el informe: queda en su bloque. */
export type RunMeta = { corte: string | null; sincronizacion: number | null; ejecucion: number | null; version_catalogo: number | null; version_reglas: string | null };

export async function loadBiPlusBlocks(tenantId: string, elements: BiPlusElement[], scope: Scope, options: { slug?: string } = {}): Promise<{ blocks: Map<string, BlockResult>; meta: RunMeta }> {
  const wants = (block: BiPlusElement["bloque"]) => elements.some((element) => element.bloque === block);
  const needsCatalog = elements.some((element) => ["cobertura", "hallazgos", "limitaciones"].includes(element.bloque));
  // La última revisión se pide siempre: da el corte y las versiones que quedan en el registro.
  const needsRun = true;
  const safe = <T>(promise: Promise<T>) => promise.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));

  const [catalog, run, settings, plan, fiscal] = await Promise.all([
    needsCatalog ? safe(getControlCatalog(tenantId)) : null,
    needsRun ? safe(getLatestRun(tenantId)) : null,
    wants("contexto") ? safe(getAuditSettings(tenantId)) : null,
    wants("plan") ? safe(getPlan(tenantId)) : null,
    wants("conciliacion_fiscal") ? safe(getFiscalSummary(tenantId, scope.company, Number(scope.hasta.slice(0, 4)))) : null,
  ]);

  const failure = (error: unknown): BlockResult =>
    restricted(error)
      ? { bloque: "restringido", mensaje: (error as Error).message }
      : { bloque: "error", mensaje: error instanceof EngineError ? error.message : "No se han podido cargar los datos de este bloque." };

  const results = new Map<string, BlockResult>();
  for (const element of elements) {
    // La narrativa se resuelve al final, cuando ya existen los datos sobre los que se escribe.
    if (element.bloque === "narrativa") continue;
    const dependencies = { contexto: [run, settings], cobertura: [catalog, run], hallazgos: [catalog, run], plan: [plan], conciliacion_fiscal: [fiscal], limitaciones: [catalog, run], narrativa: [] }[element.bloque];
    const failed = dependencies.find((item) => item && !item.ok);
    if (failed && !failed.ok) {
      results.set(element.id, failure(failed.error));
      continue;
    }
    try {
      results.set(element.id, await build(tenantId, element, scope, { catalog: catalog?.ok ? catalog.value : null, run: run?.ok ? run.value : null, settings: settings?.ok ? settings.value : null, plan: plan?.ok ? plan.value : null, fiscal: fiscal?.ok ? fiscal.value : null }));
    } catch (error) {
      results.set(element.id, failure(error));
    }
  }
  const execution = run?.ok ? run.value.ejecucion : null;
  const meta: RunMeta = {
    corte: run?.ok ? (run.value.corte.fin ?? execution?.corte ?? null) : null,
    sincronizacion: run?.ok ? run.value.corte.sincronizacion_id : null,
    ejecucion: execution?.id ?? null,
    version_catalogo: execution?.version_catalogo ?? null,
    version_reglas: execution?.version_reglas ?? null,
  };
  const narratives = elements.filter((element) => element.bloque === "narrativa");
  if (narratives.length) {
    // La huella es la de los datos de los demás bloques: si cambian, la narrativa guardada queda desfasada.
    const huella = outputHash(results);
    const { hasContent } = buildNarrativePayload({ blocks: [...results.values()], scope, meta });
    const saved = options.slug && !(run && !run.ok && restricted(run.error)) ? await latestNarrative(tenantId, options.slug, scope).catch(() => null) : null;
    // Sin acceso a BI+ (módulo o ámbito) tampoco se enseña lo que Claude redactó con esos datos.
    const denied = run && !run.ok && restricted(run.error) ? failure(run.error) : null;
    for (const element of narratives) {
      if (denied) {
        results.set(element.id, denied);
        continue;
      }
      results.set(element.id, { bloque: "narrativa", hay_contenido: hasContent, guardada: saved, desfasada: saved !== null && saved.huella !== huella, huella, alcance: scope });
    }
  }
  return { blocks: results, meta };
}

type Loaded = {
  catalog: ControlCatalog | null;
  run: Awaited<ReturnType<typeof getLatestRun>> | null;
  settings: Awaited<ReturnType<typeof getAuditSettings>> | null;
  plan: ImprovementPlan | null;
  fiscal: FiscalSummary | null;
};

async function build(tenantId: string, element: BiPlusElement, scope: Scope, loaded: Loaded): Promise<BiPlusData> {
  const execution = loaded.run?.ejecucion ?? null;
  switch (element.bloque) {
    case "contexto":
      return {
        bloque: "contexto",
        corte: loaded.run?.corte.fin ?? execution?.corte ?? null,
        sincronizacion: loaded.run?.corte.sincronizacion_id ?? null,
        version_catalogo: execution?.version_catalogo ?? null,
        version_reglas: execution?.version_reglas ?? null,
        ejecucion: execution?.id ?? null,
        cuadre_correcto: loaded.run?.corte.cuadre_correcto ?? false,
        materialidad: loaded.settings?.materialidad ?? "0",
        marco: loaded.settings?.marco ?? "pgc",
        periodo: { desde: scope.desde, hasta: scope.hasta },
        empresa: scope.company ?? null,
      };
    case "cobertura":
      return { bloque: "cobertura", familias: element.familias, cobertura: coverageOf(required(loaded.catalog), execution, element.familias) };
    case "hallazgos": {
      const catalog = required(loaded.catalog);
      const rules = element.familias.length ? inScope(catalog, element.familias).map((control) => control.id) : [];
      const coverage = coverageOf(catalog, execution, element.familias);
      // Familias sin ningún control: nada que listar (no se piden todos los hallazgos por error).
      const list =
        element.familias.length && rules.length === 0
          ? { total: 0, hallazgos: [] as FindingList["hallazgos"] }
          : await listFindings(tenantId, { estado: element.solo_abiertos ? OPEN_STATES : [], regla: rules, orden: "severidad" });
      return { bloque: "hallazgos", familias: element.familias, solo_abiertos: element.solo_abiertos, total: list.total, hallazgos: list.hallazgos.slice(0, element.limite), cobertura: coverage };
    }
    case "plan": {
      const plan = required(loaded.plan);
      return { bloque: "plan", acciones: plan.acciones.slice(0, element.limite), total: plan.acciones.length, cartera: plan.cartera };
    }
    case "conciliacion_fiscal": {
      const fiscal = required(loaded.fiscal);
      return { bloque: "conciliacion_fiscal", ejercicio: fiscal.ejercicio, empresa: fiscal.empresa?.nombre ?? null, controles: fiscal.controles, faltan: fiscal.faltan };
    }
    case "narrativa":
      throw new EngineError("invalid", "La narrativa se prepara después de los demás bloques.");
    case "limitaciones": {
      const coverage = coverageOf(required(loaded.catalog), execution, []);
      const notices = [...FIXED_NOTICES];
      if (!coverage.hay_revision) notices.unshift("Todavía no se ha ejecutado ninguna revisión: este informe no tiene resultados de controles.");
      if (coverage.sin_resultado > 0) notices.push(`${coverage.sin_resultado} de ${coverage.total} controles del catálogo no tienen resultado en la última revisión.`);
      if (!loaded.run?.corte.cuadre_correcto) notices.push("La última sincronización no cuadra al céntimo: las cifras pueden estar incompletas.");
      return {
        bloque: "limitaciones",
        avisos: notices,
        sin_resultado: coverage.reglas.filter((rule) => rule.estado === "no_probado").map((rule) => ({ regla: rule.regla, nombre: rule.nombre, motivo: rule.motivo })),
      };
    }
  }
}

function required<T>(value: T | null): T {
  if (value === null) throw new EngineError("invalid", "Faltan datos para este bloque.");
  return value;
}

/** Huella estable de la salida: mismo contenido, misma huella, sea cual sea el orden de las claves. */
export function outputHash(results: Map<string, BlockResult>): string {
  const canonical = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(canonical)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
        : value;
  const ordered = [...results.entries()].sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify(canonical(ordered))).digest("hex");
}
