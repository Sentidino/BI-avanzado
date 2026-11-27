/**
 * Narrativa verificada de un informe de BI+ (07c). Sin acceso a datos ni a Claude, para poder
 * probarla con todo detalle. Claude solo redacta; las cifras son del motor.
 *
 * Qué entra aquí:
 * - `buildNarrativePayload`: los resultados de los bloques del informe (los que el usuario puede
 *   ver) convertidos en lo único que recibe Claude, con la lista de referencias que puede citar;
 * - `narrativeSchema`: la forma de lo que devuelve Claude;
 * - `verifyNarrative` (prompt P10): comprueba cada afirmación antes de enseñarla. **Lo que no pasa
 *   se suprime y se dice**; nunca se enseña una afirmación sin comprobar ni se corrige a mano.
 */
import { z } from "zod";

import { allowedNumbers, figureAllowed, figuresIn, type Unit } from "@/lib/ai-checks";

import type { BlockResult, RunMeta, Scope } from "./bi-plus-blocks";

const line = (max: number) => z.string().trim().min(1).max(max);
const route = z.string().regex(/^\/[a-z0-9/-]*$/, "Debe ser una ruta interna.").max(120);
const evidences = z.array(line(60)).min(1).max(6);

export const NARRATIVE_TOOL_NAME = "redactar_narrativa";

export const narrativeSchema = z
  .object({
    gerencia: z
      .object({
        resumen: z.object({ texto: line(700), evidencias: evidences }).strict(),
        puntos: z
          .array(
            z
              .object({
                hecho: line(400),
                significado: line(400),
                abrir: route.nullable(),
                responsable: line(120).nullable(),
                evidencias: evidences,
              })
              .strict(),
          )
          .max(5),
        decision: z.object({ texto: line(400), evidencias: evidences }).strict().nullable(),
      })
      .strict(),
    anexo: z
      .object({
        notas: z.array(z.object({ texto: line(500), evidencias: evidences }).strict()).max(8),
        limitaciones: z.array(line(300)).max(6),
      })
      .strict(),
  })
  .strict();
export type Narrative = z.infer<typeof narrativeSchema>;

/** Lo que se guarda y se enseña: resumen y decisión pueden haberse suprimido. */
export type VerifiedNarrative = {
  gerencia: { resumen: Narrative["gerencia"]["resumen"] | null; puntos: Narrative["gerencia"]["puntos"]; decision: Narrative["gerencia"]["decision"] };
  anexo: Narrative["anexo"];
};
export type Suppressed = { donde: string; motivo: string };
export type StoredNarrative = { narrativa: VerifiedNarrative; suprimidos: Suppressed[] };

/** Lo guardado se vuelve a validar al leerlo: la base de datos no es de fiar para enseñar cifras. */
export const storedNarrativeSchema = z
  .object({
    narrativa: narrativeSchema.extend({ gerencia: narrativeSchema.shape.gerencia.extend({ resumen: narrativeSchema.shape.gerencia.shape.resumen.nullable() }) }),
    suprimidos: z.array(z.object({ donde: z.string().max(100), motivo: z.string().max(200) }).strict()).max(40),
  })
  .strict();

// ———————————————————————————————— datos que recibe Claude ————————————————————————————————

/** Estados con una conclusión. Cualquier otro (sin ejecutar, no probado, no aplica) es «no evaluable». */
const CONCLUDED = new Set(["conforme", "incidencia", "revision"]);
const MAX_CONTROLS = 60;
const MAX_FINDINGS = 40;
const MAX_ACTIONS = 30;

type Block<K extends BlockResult["bloque"]> = Extract<BlockResult, { bloque: K }>;
const only = <K extends BlockResult["bloque"]>(blocks: BlockResult[], kind: K) => blocks.filter((block): block is Block<K> => block.bloque === kind);

export type NarrativePayload = ReturnType<typeof buildNarrativePayload>["payload"];
export type NarrativeContext = {
  /** Referencias que Claude puede citar. Cualquier otra no existe. */
  refs: string[];
  /** Los datos enviados: todo número que se escriba tiene que estar aquí. */
  data: unknown;
  /** Rutas a las que se puede mandar al lector: solo las de lo que ve su usuario. */
  routes: string[];
  /** Personas que aparecen como responsables en los datos. */
  people: string[];
  /** Años del periodo y de los datos. Otro año es otro periodo. */
  years: number[];
  empresa: number | null;
  /** Con cobertura completa y nada abierto se puede decir que todo está bien; en otro caso, no. */
  clean: boolean;
};

export function buildNarrativePayload(input: { blocks: BlockResult[]; scope: Scope; meta: RunMeta }): { payload: Record<string, unknown>; context: NarrativeContext; hasContent: boolean } {
  const blocks = input.blocks;
  const refs = new Set<string>();
  const routes = new Set<string>(["/bi-plus"]);
  const people = new Set<string>();

  const context = only(blocks, "contexto")[0];
  refs.add("contexto");
  const contexto = {
    corte: context?.corte ?? input.meta.corte,
    periodo: { desde: input.scope.desde, hasta: input.scope.hasta },
    empresa: input.scope.company ?? null,
    moneda: "EUR",
    version_reglas: context?.version_reglas ?? input.meta.version_reglas,
    marco_contable: context?.marco ?? null,
    materialidad_importe: context?.materialidad ?? null,
    cuadre_correcto: context?.cuadre_correcto ?? null,
  };

  const coverageBlocks = [...only(blocks, "cobertura").map((b) => ({ familias: b.familias, c: b.cobertura })), ...only(blocks, "hallazgos").map((b) => ({ familias: b.familias, c: b.cobertura }))];
  if (coverageBlocks.length) refs.add("cobertura");
  const coberturas = coverageBlocks.map(({ familias, c }) => ({
    familias,
    controles_total: c.total,
    ejecutados: c.ejecutados,
    conformes: c.conformes,
    con_incidencia: c.incidencias,
    en_revision: c.revision,
    no_probados: c.no_probado,
    sin_resultado: c.sin_resultado,
    hay_revision: c.hay_revision,
  }));
  const controls = new Map<string, Record<string, unknown>>();
  for (const { c } of coverageBlocks) {
    for (const rule of c.reglas) {
      if (controls.has(rule.regla) || controls.size >= MAX_CONTROLS) continue;
      // Un control sin concluir no tiene «cero excepciones»: no se sabe. Se envía null.
      controls.set(rule.regla, { regla: rule.regla, nombre: rule.nombre, familia: rule.familia, estado: rule.estado, excepciones: CONCLUDED.has(rule.estado) ? rule.excepciones : null, motivo: rule.motivo });
      refs.add(`control:${rule.regla}`);
    }
  }

  const findings = new Map<number, Record<string, unknown>>();
  const findingTotals: { familias: string[]; total: number; mostrados: number }[] = [];
  for (const block of only(blocks, "hallazgos")) {
    findingTotals.push({ familias: block.familias, total: block.total, mostrados: block.hallazgos.length });
    for (const item of block.hallazgos) {
      if (findings.has(item.id) || findings.size >= MAX_FINDINGS) continue;
      findings.set(item.id, { id: item.id, regla: item.regla, titulo: item.titulo, severidad: item.severidad, estado: item.estado, importe_observado: item.importe_observado, responsable: item.responsable, vence: item.vence, vencido: item.vencido });
      refs.add(`hallazgo:${item.id}`);
      routes.add(`/bi-plus/hallazgos/${item.id}`);
      if (item.responsable) people.add(item.responsable);
    }
  }
  if (findingTotals.length) routes.add("/bi-plus/hallazgos");

  const actions = new Map<number, Record<string, unknown>>();
  let cartera: Record<string, unknown> | null = null;
  for (const block of only(blocks, "plan")) {
    cartera = { impacto_neto_anual: block.cartera.previsto.neto_anualizado, acciones_total: block.total };
    for (const item of block.acciones) {
      if (actions.has(item.id) || actions.size >= MAX_ACTIONS) continue;
      actions.set(item.id, { id: item.id, titulo: item.titulo, estado: item.estado, prioridad: item.prioridad, responsable: item.responsable, vence: item.vence, impacto_neto_anual: item.cuantificacion.neto_anualizado });
      refs.add(`accion:${item.id}`);
      routes.add(`/bi-plus/plan/${item.id}`);
      if (item.responsable) people.add(item.responsable);
    }
  }
  if (only(blocks, "plan").length) routes.add("/bi-plus/plan");

  let fiscal: Record<string, unknown> | null = null;
  const fiscalBlock = only(blocks, "conciliacion_fiscal")[0];
  if (fiscalBlock) {
    routes.add("/bi-plus/fiscalidad");
    fiscalBlock.faltan.forEach((item) => routes.add(item.enlace));
    for (const control of fiscalBlock.controles) refs.add(`control:${control.regla}`);
    fiscal = {
      ejercicio: fiscalBlock.ejercicio,
      controles: fiscalBlock.controles.map((control) => ({
        regla: control.regla,
        nombre: control.nombre,
        estado: control.estado,
        hallazgos_abiertos: CONCLUDED.has(control.estado) ? control.hallazgos_abiertos : null,
        importe_abierto: CONCLUDED.has(control.estado) ? control.importe_abierto : null,
        motivo: control.motivo,
      })),
      faltan: fiscalBlock.faltan.map((item) => ({ texto: item.texto, enlace: item.enlace })),
    };
  }

  const limits = only(blocks, "limitaciones")[0];
  const payload = {
    contexto,
    coberturas,
    controles: [...controls.values()],
    hallazgos: [...findings.values()],
    hallazgos_por_bloque: findingTotals,
    plan: { cartera, acciones: [...actions.values()] },
    conciliacion_fiscal: fiscal,
    limitaciones_de_la_app: limits?.avisos ?? [],
    controles_no_probados: limits?.sin_resultado ?? [],
    rutas_permitidas: [...routes],
    referencias: [...refs],
  };

  const incomplete = coberturas.some((c) => !c.hay_revision || c.sin_resultado > 0 || c.no_probados > 0 || c.con_incidencia > 0 || c.en_revision > 0);
  const openFindings = findingTotals.some((f) => f.total > 0);
  const fiscalOpen = fiscalBlock ? fiscalBlock.faltan.length > 0 || fiscalBlock.controles.some((c) => c.estado !== "conforme") : false;
  const dates = JSON.stringify(payload).match(/\b(?:19|20)\d{2}(?=-\d{2}-\d{2})/g) ?? [];
  const years = new Set<number>([Number(input.scope.desde.slice(0, 4)), Number(input.scope.hasta.slice(0, 4)), ...dates.map(Number)]);
  if (fiscalBlock) years.add(fiscalBlock.ejercicio);

  return {
    payload,
    context: {
      refs: [...refs],
      data: payload,
      routes: [...routes],
      people: [...people],
      years: [...years],
      empresa: input.scope.company ?? null,
      clean: coverageBlocks.length > 0 && !incomplete && !openFindings && !fiscalOpen,
    },
    hasContent: refs.size > 1,
  };
}

// ———————————————————————————————— verificación (P10) ————————————————————————————————

/** Todos los números de los datos, también las partes de las fechas (2026-10-31 → 2026, 10, 31). */
function numbersIn(data: unknown): Set<number> {
  const found = new Set<number>();
  const add = (value: number) => {
    if (Number.isFinite(value)) found.add(Math.abs(value));
  };
  const visit = (node: unknown) => {
    if (typeof node === "number") add(node);
    else if (typeof node === "string") {
      if (/^-?\d+(\.\d+)?$/.test(node)) add(Number(node));
      for (const part of node.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []) part.split("-").forEach((piece) => add(Number(piece)));
    } else if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === "object") Object.values(node).forEach(visit);
  };
  visit(data);
  return found;
}

const WORDS: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100, ciento: 100, mil: 1000, millon: 1_000_000, millones: 1_000_000 };
const COUNTABLE = "€|euros?|dias?|hallazgos?|controles?|acciones?|incidencias?|diferencias?|excepciones?|declaraciones?|meses|semanas|empresas?|periodos?";
/** Se aplica a texto sin tildes: «cinco mil euros», «tres hallazgos», «dos millones de euros» no. */
const WORD_FIGURE = new RegExp(`\\b(${Object.keys(WORDS).join("|")})(?:\\s+(mil|millones|millon))?\\s+(${COUNTABLE})(?![a-z])`, "gu");
/** Números sueltos: no pegados a letras (F04, G01), a otros dígitos ni a guiones (fechas, identificadores). */
const BARE = /(?<![\p{L}\d:_/-])(\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?(?![\p{L}\d/-])/gu;

const strip = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Números escritos que no están en los datos: con unidad, sueltos o con palabras. */
export function unsupportedNumbers(texts: string[], data: unknown): string[] {
  const allowed = allowedNumbers(data);
  const bare = numbersIn(data);
  const wrong = new Set<string>();
  for (const text of texts) {
    for (const figure of figuresIn(text)) if (!figureAllowed(figure, allowed)) wrong.add(figure.text.trim());
    // Sin las cifras con unidad, que ya se han comprobado, quedan los números sueltos.
    const rest = text.replace(/(\d{1,3}(?:\.\d{3})+|\d+)(?:[,.](\d+))?\s*(€|euros?\b|%|por ciento\b|días?\b)/giu, " ");
    for (const match of rest.matchAll(BARE)) {
      const value = Number(match[1]!.replaceAll(".", ""));
      if (!bare.has(value)) wrong.add(match[0].trim());
    }
    for (const match of strip(text).matchAll(WORD_FIGURE)) {
      const base = WORDS[match[1]!] ?? 1;
      const multiplier = match[2] ? (WORDS[match[2]] ?? 1) : 1;
      const value = base * multiplier;
      const noun = match[3]!;
      const unit: Unit | null = noun.startsWith("euro") || noun === "€" ? "euros" : noun.startsWith("dia") ? "dias" : null;
      const ok = unit ? allowed[unit].some((candidate) => Math.abs(Math.abs(candidate) - value) < 1e-9) : bare.has(value);
      if (!ok) wrong.add(match[0].trim());
    }
  }
  return [...wrong];
}

const ALL_CLEAR = /\b(todo (?:est[aá]|va|queda|sale)? ?(?:correcto|conforme|bien|en orden)|sin (?:diferencias|incidencias|hallazgos|errores|problemas)|ning[uú]n(?:a)? (?:diferencia|incidencia|hallazgo|error|problema)|no (?:hay|existen|se han? (?:detectado|encontrado)) (?:diferencias|incidencias|hallazgos|errores|problemas)|(?:conformes?|correct[oa]s?) en (?:todos|todas)|cero (?:hallazgos|incidencias|diferencias))\b/iu;
const QUALIFIED = /controles? (?:que se han )?ejecutados?|ejecutados/iu;

/** ¿Por qué no puede enseñarse este texto? null si pasa. */
function problem(texts: string[], evidencias: string[], ctx: NarrativeContext): string | null {
  const refs = new Set(ctx.refs);
  if (evidencias.length === 0) return "No cita ninguna evidencia.";
  const unknown = evidencias.filter((ref) => !refs.has(ref));
  if (unknown.length) return "Cita una referencia que no existe en este informe o que no está en tu alcance.";
  const joined = texts.join(" ");
  const years = joined.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  if (years.some((year) => !ctx.years.includes(Number(year)))) return "Habla de un periodo distinto del informe.";
  for (const match of joined.matchAll(/empresa n\.?\s?º\s*(\d+)/giu)) {
    if (ctx.empresa === null || Number(match[1]) !== ctx.empresa) return "Habla de una empresa que no es la del alcance del informe.";
  }
  if (ALL_CLEAR.test(joined) && !QUALIFIED.test(joined) && !ctx.clean) return "Dice que todo está bien con controles sin ejecutar, sin resultado o con diferencias abiertas.";
  const numbers = unsupportedNumbers(texts, ctx.data);
  if (numbers.length) return "Incluye una cifra que no está en los datos del informe o la da con otra unidad.";
  return null;
}

/** Comprueba la narrativa. Lo que no pasa se suprime y queda anotado el motivo, nunca el texto. */
export function verifyNarrative(value: Narrative, ctx: NarrativeContext): StoredNarrative {
  const suprimidos: Suppressed[] = [];
  const check = (donde: string, texts: string[], evidencias: string[], extra?: () => string | null): boolean => {
    const reason = problem(texts, evidencias, ctx) ?? extra?.() ?? null;
    if (reason) suprimidos.push({ donde, motivo: reason });
    return reason === null;
  };
  const known = new Set(ctx.people.map((name) => name.toLowerCase()));
  const routes = new Set(ctx.routes);

  const resumen = value.gerencia.resumen;
  const summaryOk = check("Resumen para gerencia", [resumen.texto], resumen.evidencias);
  const puntos = value.gerencia.puntos.filter((punto, index) =>
    check(`Punto ${index + 1} para gerencia`, [punto.hecho, punto.significado], punto.evidencias, () => {
      if (punto.abrir !== null && !routes.has(punto.abrir)) return "Manda a una pantalla que no está entre las de este informe.";
      if (punto.responsable !== null && !known.has(punto.responsable.toLowerCase())) return "Nombra a un responsable que no consta en los datos.";
      return null;
    }),
  );
  const decision = value.gerencia.decision;
  const decisionOk = decision ? check("Decisión para gerencia", [decision.texto], decision.evidencias) : true;
  const notas = value.anexo.notas.filter((nota, index) => check(`Nota ${index + 1} del anexo`, [nota.texto], nota.evidencias));
  const limitaciones = value.anexo.limitaciones.filter((texto, index) => check(`Limitación ${index + 1} del anexo`, [texto], ["contexto"]));

  return {
    narrativa: { gerencia: { resumen: summaryOk ? resumen : null, puntos, decision: decisionOk ? decision : null }, anexo: { notas, limitaciones } },
    suprimidos,
  };
}

/** ¿Queda algo que enseñar tras la verificación? */
export function hasShowableContent(value: VerifiedNarrative): boolean {
  return Boolean(value.gerencia.resumen) || value.gerencia.puntos.length > 0 || Boolean(value.gerencia.decision) || value.anexo.notas.length > 0 || value.anexo.limitaciones.length > 0;
}
