/**
 * Supuestos de un escenario leídos del formulario. Sin dependencias de servidor, para poder
 * probarlo: lo usa la acción y lo comprueba vitest. El motor vuelve a validarlo todo.
 */
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const NUMBER = /^-?\d{1,6}([.,]\d{1,4})?$/;

/** Número del formulario (admite coma decimal) o null si está vacío; `undefined` si no es válido. */
function amount(form: FormData, key: string): string | null | undefined {
  const value = text(form, key);
  if (value === "") return null;
  return NUMBER.test(value) ? value.replace(",", ".") : undefined;
}

const ASSUMPTION_FIELDS = ["crecimiento_ventas_pct", "margen_bruto_pct", "personal_variacion_pct", "otros_gastos_variacion_pct", "dias_cobro", "dias_pago", "tipo_impuesto_pct"] as const;

const CAPEX_SLOTS = 3;
const LOAN_SLOTS = 2;
const INTEGER = /^\d{1,4}$/;

/** Entero del formulario, o null si está vacío; `undefined` si no es válido. */
function whole(form: FormData, key: string): number | null | undefined {
  const value = text(form, key);
  if (value === "") return null;
  return INTEGER.test(value) ? Number(value) : undefined;
}

type Group = { items: Record<string, unknown>[] } | { error: string };

/** Una fila opcional del formulario: vacía se omite, a medias es un error que dice qué falta. */
function slotGroup(form: FormData, slots: number, label: string, prefix: string, fields: { key: string; name: string; kind: "text" | "amount" | "int"; required: boolean }[]): Group {
  const items: Record<string, unknown>[] = [];
  for (let slot = 1; slot <= slots; slot += 1) {
    const raw = fields.map((field) => text(form, `${prefix}_${slot}_${field.key}`));
    if (raw.every((value) => value === "")) continue;
    const item: Record<string, unknown> = {};
    for (const field of fields) {
      const key = `${prefix}_${slot}_${field.key}`;
      const parsed = field.kind === "text" ? text(form, key) || null : field.kind === "amount" ? amount(form, key) : whole(form, key);
      if (parsed === undefined) return { error: `${label} ${slot}: el valor de «${field.name}» no es válido.` };
      if (parsed === null) {
        if (field.required) return { error: `${label} ${slot} está incompleto: falta «${field.name}».` };
        continue;
      }
      item[field.name] = parsed;
    }
    items.push(item);
  }
  return { items };
}

/** Supuestos del formulario. Los vacíos se omiten: toman el valor histórico de la base. */
export function parseAssumptions(form: FormData): { supuestos: Record<string, unknown> } | { error: string } {
  const supuestos: Record<string, unknown> = {};
  for (const field of ASSUMPTION_FIELDS) {
    const value = amount(form, field);
    if (value === undefined) return { error: `El valor de «${field}» no es un número válido.` };
    if (value !== null) supuestos[field] = value;
  }
  const horizonte = Number(form.get("horizonte") || 12);
  if (!Number.isInteger(horizonte) || horizonte < 1 || horizonte > 36) return { error: "El horizonte es de 1 a 36 meses." };
  supuestos.horizonte = horizonte;
  const capex = slotGroup(form, CAPEX_SLOTS, "CAPEX", "capex", [
    { key: "nombre", name: "nombre", kind: "text", required: true },
    { key: "importe", name: "importe", kind: "amount", required: true },
    { key: "mes", name: "mes", kind: "int", required: true },
    { key: "servicio", name: "puesta_en_servicio_mes", kind: "int", required: false },
    { key: "vida", name: "vida_util_meses", kind: "int", required: true },
    { key: "residual", name: "valor_residual", kind: "amount", required: false },
  ]);
  if ("error" in capex) return { error: capex.error };
  const loans = slotGroup(form, LOAN_SLOTS, "Préstamo", "prestamo", [
    { key: "nombre", name: "nombre", kind: "text", required: true },
    { key: "importe", name: "importe", kind: "amount", required: true },
    { key: "mes", name: "mes_disposicion", kind: "int", required: true },
    { key: "tipo", name: "tipo_interes_pct", kind: "amount", required: true },
    { key: "plazo", name: "plazo_meses", kind: "int", required: true },
    { key: "carencia", name: "carencia_meses", kind: "int", required: false },
    { key: "comision", name: "comision_apertura_pct", kind: "amount", required: false },
  ]);
  if ("error" in loans) return { error: loans.error };
  if (capex.items.length > 0) supuestos.capex = capex.items;
  if (loans.items.length > 0) supuestos.prestamos = loans.items;
  return { supuestos };
}

