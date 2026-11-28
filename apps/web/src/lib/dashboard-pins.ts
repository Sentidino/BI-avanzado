/**
 * «Mi dashboard» (DASH-1): elementos de los informes que un usuario fija en su página personal.
 * Sin acceso a datos, para poder probarlo.
 *
 * Se guarda una **referencia** (informe y elemento), no una copia de la configuración: si el informe
 * cambia, el elemento cambia; si desaparece, se avisa. Los permisos se comprueban al pintar, no al
 * fijar, y los datos de cada elemento pasan por las mismas consultas, con el ámbito del usuario.
 */
import { LAYOUT_VERSION, type Layout } from "@/lib/reports/layout";
import type { ReportConfig, ReportElement } from "@/lib/reports/schema";

/** Identificador con el que se guarda la disposición personal de esta página. */
export const MY_DASHBOARD = "mi-dashboard";
/** Tope por usuario: una página con cien bloques no es un dashboard. */
export const MAX_PINS = 24;

export type Pin = { slug: string; id: string };

/** Clave única de un elemento fijado: sirve de identificador dentro de «Mi dashboard». */
export const pinKey = (slug: string, id: string): string => `${slug}:${id}`;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Separa una clave que llega del navegador. null si no tiene la forma de una referencia. */
export function parsePinKey(key: unknown): Pin | null {
  if (typeof key !== "string") return null;
  const [slug, id, ...rest] = key.split(":");
  if (rest.length || !slug || !id || slug.length > 80 || id.length > 60 || !SLUG.test(slug) || !SLUG.test(id)) return null;
  return { slug, id };
}

/**
 * Qué se puede fijar. Los bloques de BI+ no: dependen del contexto del informe (su corte, su
 * narrativa, sus permisos) y fuera de él dirían otra cosa.
 */
export const isPinnable = (element: ReportElement): boolean => element.tipo !== "bi_plus";

export type ResolvedPins = {
  /** Elementos que se pintan, en el orden en que se fijaron, con la clave como identificador. */
  elements: ReportElement[];
  /** Referencias cuyo informe o elemento ya no existe (o ya no se puede fijar). */
  missing: Pin[];
};

/**
 * Convierte las referencias en elementos con la configuración VIGENTE de cada informe. Un informe
 * al que el usuario ya no llega no se enseña ni se lista: no se revela que existe.
 */
export function resolvePins(pins: readonly Pin[], reports: ReadonlyMap<string, ReportConfig | null>, canSee: (report: ReportConfig) => boolean): ResolvedPins {
  const elements: ReportElement[] = [];
  const missing: Pin[] = [];
  const seen = new Set<string>();
  for (const pin of pins) {
    const key = pinKey(pin.slug, pin.id);
    if (seen.has(key)) continue;
    seen.add(key);
    const report = reports.get(pin.slug);
    if (!report) {
      missing.push(pin);
      continue;
    }
    if (!canSee(report)) continue;
    const element = report.elementos.find((item) => item.id === pin.id);
    if (!element || !isPinnable(element)) {
      missing.push(pin);
      continue;
    }
    elements.push({ ...element, id: key });
  }
  return { elements, missing };
}

/** Informe sintético con los elementos fijados. No se guarda: se arma en cada visita. */
export function dashboardReport(elements: ReportElement[]): ReportConfig {
  return {
    esquema: 1,
    slug: MY_DASHBOARD,
    titulo: "Mi dashboard",
    descripcion: "",
    acceso: "lector",
    filtros: { periodo: "anio", detalle_fijo: false, dependencias: {} },
    elementos: elements,
  };
}

/**
 * Disposición con la que se pinta: la personal del usuario si es válida y, si no, el orden en que
 * fijó los elementos. Siempre en flujo (en orden y sin huecos): las posiciones de rejilla de
 * informes distintos no tienen sentido juntas.
 */
export function effectiveLayout(saved: Layout | null, keys: readonly string[]): Layout {
  if (saved && saved.version === LAYOUT_VERSION) return saved;
  return { version: LAYOUT_VERSION, orden: [...keys], ocultos: [] };
}
