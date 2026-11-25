/**
 * Comprobaciones comunes de lo que escribe Claude en el CRM (guion de llamada e informes).
 * Sin acceso a datos, para probarlo. Claude redacta; las cifras son de la app.
 */

/** Cifras con unidad: «520.000 €», «70,59 %», «13 días». Formato es-ES y también con punto decimal. */
const FIGURE = /(\d{1,3}(?:\.\d{3})+|\d+)(?:[,.](\d+))?\s*(€|euros?\b|%|por ciento\b|días?\b)/giu;

export type Unit = "euros" | "porcentaje" | "dias";
export type Figure = { text: string; value: number; decimals: number; unit: Unit };

const unitOf = (symbol: string): Unit => (symbol === "€" || symbol.toLowerCase().startsWith("euro") ? "euros" : symbol.startsWith("d") ? "dias" : "porcentaje");

export function figuresIn(text: string): Figure[] {
  const found: Figure[] = [];
  for (const match of text.matchAll(FIGURE)) {
    const whole = match[1]!.replaceAll(".", "");
    const fraction = match[2] ?? "";
    // «1.234» con unidad es un millar; «12.5 %» es un decimal (pocos dígitos tras el punto).
    found.push({ text: match[0], value: Number(fraction ? `${whole}.${fraction}` : whole), decimals: fraction.length, unit: unitOf(match[3]!) });
  }
  return found;
}

/** Qué campos de los datos dan cifras de cada unidad. Una cifra solo vale si está en un campo de su
 * misma unidad: los 10 días en etapa no justifican un «10 %». */
const FIELDS: Record<Unit, RegExp> = {
  euros: /^(?!.*_pct$).*(importe|objetivo|contratado|ponderado|prevision|deficit|excedente|saldo|variacion|impacto)/,
  porcentaje: /probabilidad|^oportunidad$|automatica|^tasa(_|$)|^a_oportunidad|cobertura|cumplimiento|^umbral$|_pct$|^peso/,
  dias: /dias|^days$/,
};

export type Allowed = Record<Unit, number[]>;

/** Cifras presentes en los datos, por unidad. Los tantos por uno («0.7059») cuentan también como
 * porcentaje («70,59 %»). */
export function allowedNumbers(data: unknown): Allowed {
  const pools: Record<Unit, Set<number>> = { euros: new Set(), porcentaje: new Set(), dias: new Set() };
  const visit = (node: unknown, key = "") => {
    const value = typeof node === "number" ? node : typeof node === "string" && /^-?\d+(\.\d+)?$/.test(node) ? Number(node) : null;
    if (value !== null && Number.isFinite(value)) {
      for (const unit of Object.keys(FIELDS) as Unit[]) {
        if (!FIELDS[unit].test(key)) continue;
        pools[unit].add(value);
        if (unit === "porcentaje" && Math.abs(value) <= 1) pools[unit].add(value * 100);
      }
    } else if (Array.isArray(node)) node.forEach((item) => visit(item, key));
    else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) visit(v, k);
  };
  visit(data);
  return { euros: [...pools.euros], porcentaje: [...pools.porcentaje], dias: [...pools.dias] };
}

const roundTo = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;

/** Una cifra vale si es un dato de su unidad, igual o redondeado a los decimales que se escriben.
 * Se compara sin signo: «cae 80.000 €» describe una variación de -80000. */
export function figureAllowed(figure: Figure, allowed: Allowed): boolean {
  return allowed[figure.unit].some((value) => Math.abs(roundTo(Math.abs(value), figure.decimals) - figure.value) < 1e-9);
}

/** Cifras escritas que no están en los datos, sin repetir. */
export function inventedFigures(texts: string[], data: unknown): string[] {
  const allowed = allowedNumbers(data);
  const invented = new Set<string>();
  for (const text of texts) for (const figure of figuresIn(text)) if (!figureAllowed(figure, allowed)) invented.add(figure.text.trim());
  return [...invented];
}

/** Todos los textos de un objeto, para buscar cifras. */
export function textsIn(value: unknown): string[] {
  const out: string[] = [];
  const visit = (node: unknown) => {
    if (typeof node === "string") out.push(node);
    else if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === "object") Object.values(node).forEach(visit);
  };
  visit(value);
  return out;
}

/** Lunes a viernes. Las fechas van como AAAA-MM-DD. */
export function isWorkday(iso: string): boolean {
  return ![0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
}
