/**
 * Validación de los formularios de proyectos, sin acceso a datos. Los importes y porcentajes se
 * guardan como texto decimal exacto (nunca como número de coma flotante): admiten coma o punto
 * como separador decimal y no admiten separador de miles.
 */
export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

/** «1234,5» → «1234.50». Hasta dos decimales; null si no es un número válido. */
export function decimalText(raw: string, { integerDigits = 15 }: { integerDigits?: number } = {}): string | null {
  const text = raw.trim().replace(",", ".");
  const match = new RegExp(`^(\\d{1,${integerDigits}})(?:\\.(\\d{1,2}))?$`).exec(text);
  if (!match) return null;
  return `${match[1]}.${(match[2] ?? "").padEnd(2, "0")}`;
}

export type Thresholds = { margen_minimo_pct: string; retraso_dias: number; sobrecoste_pct: string };

export function parseThresholds(form: FormData): Parsed<Thresholds> {
  const margin = decimalText(String(form.get("margen_minimo_pct") ?? ""), { integerDigits: 3 });
  const overrun = decimalText(String(form.get("sobrecoste_pct") ?? ""), { integerDigits: 3 });
  const days = String(form.get("retraso_dias") ?? "").trim();
  if (margin === null || Number(margin) > 100) return { ok: false, message: "El margen mínimo tiene que estar entre 0 y 100 %." };
  if (overrun === null || Number(overrun) > 500) return { ok: false, message: "El sobrecoste tiene que estar entre 0 y 500 %." };
  if (!/^\d{1,3}$/.test(days) || Number(days) > 365) return { ok: false, message: "El retraso tiene que ser un número de días entre 0 y 365." };
  return { ok: true, value: { margen_minimo_pct: margin, retraso_dias: Number(days), sobrecoste_pct: overrun } };
}

export type BudgetValues = { ingresos: string; personal: string; compras: string; otros: string; horas: string | null; motivo: string | null };

const BUDGET_FIELDS = [
  ["ingresos", "Los ingresos"],
  ["personal", "El coste de personal"],
  ["compras", "Las compras y subcontratas"],
  ["otros", "Los otros gastos"],
] as const;

/** Un campo vacío del presupuesto vale 0: «no presupuesto nada en esta partida». */
export function parseBudget(form: FormData): Parsed<BudgetValues> {
  const values: Record<string, string> = {};
  for (const [key, label] of BUDGET_FIELDS) {
    const raw = String(form.get(key) ?? "").trim();
    const parsed = raw === "" ? "0.00" : decimalText(raw);
    if (parsed === null) return { ok: false, message: `${label} tiene que ser un importe positivo, con dos decimales como mucho.` };
    values[key] = parsed;
  }
  const hoursRaw = String(form.get("horas") ?? "").trim();
  const hours = hoursRaw === "" ? null : decimalText(hoursRaw);
  if (hoursRaw !== "" && hours === null) return { ok: false, message: "Las horas tienen que ser un número positivo, con dos decimales como mucho." };
  const reason = String(form.get("motivo") ?? "").trim();
  if (reason.length > 500) return { ok: false, message: "El motivo no puede pasar de 500 caracteres." };
  return { ok: true, value: { ingresos: values.ingresos!, personal: values.personal!, compras: values.compras!, otros: values.otros!, horas: hours, motivo: reason === "" ? null : reason } };
}
