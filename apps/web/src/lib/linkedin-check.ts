/**
 * Generador de LinkedIn (prompt 16): entrada del formulario, salida de Claude y comprobaciones.
 * Sin acceso a datos, para probarlo.
 *
 * El generador recibe temas generalizados y material aprobado. Importes y porcentajes solo pueden
 * venir de los hechos que el usuario marca como autorizados para difusión, y los borradores no
 * pueden traer cifras que no estén en esos hechos.
 */
import { z } from "zod";

import { figuresIn, textsIn } from "@/lib/ai-checks";

export const OBJECTIVES = {
  abrir_conversacion: "Abrir conversación",
  compartir_criterio: "Compartir un criterio práctico",
  dar_a_conocer: "Dar a conocer cómo trabajamos",
} as const;
export type Objective = keyof typeof OBJECTIVES;

export const LENGTHS = { corta: 700, media: 1300, larga: 2000 } as const;
export type Length = keyof typeof LENGTHS;
export const LENGTH_LABELS: Record<Length, string> = { corta: "Corta (hasta 700 caracteres)", media: "Media (hasta 1.300)", larga: "Larga (hasta 2.000)" };

export const APPROACHES = {
  pregunta_operativa: "Pregunta operativa",
  criterio_practico: "Criterio práctico de dirección",
  abrir_conversacion: "Idea para abrir conversación",
} as const;
export type Approach = keyof typeof APPROACHES;

const field = (min: number, max: number) => z.string().trim().min(min).max(max);

export const inputSchema = z
  .object({
    autor_id: z.number().int().positive(),
    publico: field(3, 200),
    sector: field(2, 120),
    objetivo: z.enum(Object.keys(OBJECTIVES) as [Objective, ...Objective[]]),
    tema: field(5, 300),
    pregunta_mercado: field(0, 500),
    hechos: field(0, 2000),
    hechos_autorizados: z.boolean(),
    longitud: z.enum(Object.keys(LENGTHS) as [Length, ...Length[]]),
  })
  .strict();
export type LinkedinInput = z.infer<typeof inputSchema>;

/** Antes de enviar nada: cifras solo en hechos autorizados. Errores en frases para el usuario. */
export function checkInput(input: LinkedinInput): string[] {
  const errors: string[] = [];
  if (input.hechos && !input.hechos_autorizados) errors.push("Marca que los hechos están autorizados para difusión, o déjalos en blanco.");
  for (const [key, label] of [
    ["tema", "el tema"],
    ["pregunta_mercado", "la pregunta del mercado"],
    ["publico", "el público"],
    ["sector", "el sector"],
  ] as const) {
    const figures = figuresIn(input[key]).filter((f) => f.unit !== "dias");
    if (figures.length) errors.push(`Quita de ${label} los importes y porcentajes (${figures.map((f) => f.text.trim()).join(", ")}): solo pueden ir en hechos autorizados.`);
  }
  return errors;
}

const line = (max: number) => z.string().trim().min(1).max(max);

export const outputSchema = z
  .object({
    autor: line(120),
    publico: line(200),
    objetivo: line(200),
    borradores: z
      .array(
        z
          .object({
            enfoque: z.enum(Object.keys(APPROACHES) as [Approach, ...Approach[]]),
            texto_publicable: line(2200),
            formato: line(80),
            pregunta_final: line(300),
            hechos_utilizados: z.array(line(300)).max(6),
          })
          .strict(),
      )
      .length(3),
    indice_recomendado: z.number().int().min(0).max(2),
    motivo: line(500),
    metrica_de_resultado: line(300),
  })
  .strict();
export type LinkedinOutput = z.infer<typeof outputSchema>;

const plain = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9¿?]+/g, " ")
    .trim();

/** Arranques genéricos que el documento pide evitar. */
const GENERIC = /(era digital|transformaci[oó]n digital|en el mundo actual|hoy en d[ií]a|en los tiempos que corren|la digitalizaci[oó]n)/i;

export function checkOutput(output: LinkedinOutput, input: LinkedinInput): string[] {
  const errors: string[] = [];
  const max = LENGTHS[input.longitud];
  const approaches = new Set(output.borradores.map((b) => b.enfoque));
  if (approaches.size !== 3) errors.push("Los tres borradores deben tener enfoques distintos: pregunta_operativa, criterio_practico y abrir_conversacion.");
  const allowed = new Set(figuresIn(input.hechos).map((f) => f.value));
  output.borradores.forEach((draft, index) => {
    const n = index + 1;
    if (draft.texto_publicable.length > max) errors.push(`El borrador ${n} tiene ${draft.texto_publicable.length} caracteres; el máximo es ${max}.`);
    if (!draft.pregunta_final.trim().endsWith("?")) errors.push(`La pregunta final del borrador ${n} no es una pregunta.`);
    else if (!plain(draft.texto_publicable).includes(plain(draft.pregunta_final))) errors.push(`La pregunta final del borrador ${n} debe formar parte del texto publicable.`);
    const opening = draft.texto_publicable.split(/(?<=[.!?])\s+/)[0] ?? "";
    if (GENERIC.test(opening)) errors.push(`El borrador ${n} abre con una introducción genérica sobre digitalización: empieza por una situación reconocible.`);
    const invented = figuresIn(draft.texto_publicable).filter((f) => !allowed.has(f.value));
    if (invented.length) errors.push(`El borrador ${n} trae cifras que no están en los hechos autorizados: ${invented.map((f) => f.text.trim()).join(", ")}.`);
    if (!input.hechos && draft.hechos_utilizados.length) errors.push(`El borrador ${n} dice usar hechos, pero no se ha aportado ninguno.`);
  });
  return errors;
}

/** Textos de la salida que se revisan contra los nombres del CRM. */
export function outputTexts(output: LinkedinOutput): Record<string, string> {
  return Object.fromEntries(output.borradores.map((draft, index) => [`borrador_${index + 1}`, textsIn(draft).join("\n")]));
}

/** Un enlace público de LinkedIn: https y dominio linkedin.com. */
export function isLinkedinUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"));
  } catch {
    return false;
  }
}
