/**
 * Asistente del simulador (SIM-4b): forma de lo que devuelve el motor, borrador del plan, orígenes,
 * glosario y frases del resumen. Sin acceso a datos, para poder probarlo.
 *
 * Aquí **no se calcula ninguna cifra de negocio** (regla 3 de CLAUDE.md): el plan se envía al motor
 * tal cual, con los importes como texto decimal, y todo importe que se enseña viene de su respuesta.
 * Lo único que se hace con los números es darles formato.
 */
import { z } from "zod";

import { formatEuros, formatMonth } from "@/lib/format";
import { parseAmount } from "@/lib/targets-format";

const money = z.string().regex(/^-?\d+(\.\d+)?$/);

// ------------------------------------------------------------------------------------ el plan

const salesLine = z.object({
  id: z.string(),
  nombre: z.string(),
  metodo: z.enum(["importe", "unidades_precio", "serie"]),
  importe_mensual: money.optional(),
  unidades_mes: money.optional(),
  precio: money.optional(),
  serie: z.array(money).optional(),
  crecimiento_mensual_pct: money.default("0"),
  coste_pct: money.optional(),
  coste_unitario: money.optional(),
  proveedor: z.string().optional(),
});

const position = z.object({
  id: z.string(),
  nombre: z.string(),
  personas: z.number().int(),
  sueldo_bruto_anual: money,
  pagas: z.union([z.literal(12), z.literal(14), z.literal(15)]).default(12),
  coste_empresa_pct: money.default("0"),
  desde_mes: z.number().int().default(1),
  hasta_mes: z.number().int().optional(),
});

const fixedCost = z.object({
  id: z.string(),
  nombre: z.string(),
  importe_mensual: money.optional(),
  serie: z.array(money).optional(),
  subida_anual_pct: money.default("0"),
  desde_mes: z.number().int().default(1),
});

const capex = z.object({
  nombre: z.string(),
  importe: money,
  mes: z.number().int(),
  vida_util_meses: z.number().int(),
  puesta_en_servicio_mes: z.number().int().optional(),
  valor_residual: money.optional(),
});

const loan = z.object({
  nombre: z.string(),
  importe: money,
  mes_disposicion: z.number().int(),
  tipo_interes_pct: money,
  plazo_meses: z.number().int(),
  carencia_meses: z.number().int().optional(),
  comision_apertura_pct: money.optional(),
});

export const planContent = z.object({
  anio: z.number().int(),
  mes_inicio: z.number().int(),
  horizonte: z.number().int(),
  ventas: z.array(salesLine),
  puestos: z.array(position),
  gastos_fijos: z.array(fixedCost),
  dias_cobro: money,
  dias_pago: money,
  caja_inicial: money,
  clientes_inicial: money,
  proveedores_inicial: money,
  tipo_impuesto_pct: money,
  capex: z.array(capex),
  prestamos: z.array(loan),
});
export type PlanContent = z.infer<typeof planContent>;
export type SalesLine = z.infer<typeof salesLine>;
export type Position = z.infer<typeof position>;
export type FixedCost = z.infer<typeof fixedCost>;
export type Capex = z.infer<typeof capex>;
export type Loan = z.infer<typeof loan>;

export const ORIGINS = ["odoo", "usuario", "sugerido"] as const;
export type Origin = (typeof ORIGINS)[number];
const origins = z.record(z.string(), z.enum(ORIGINS));

const issue = z.object({ codigo: z.string(), paso: z.number().int(), tipo: z.enum(["aviso", "falta"]), texto: z.string() });
export const coherenceSchema = z.object({ avisos: z.array(issue), por_paso: z.record(z.string(), z.number()), total: z.number().int() });
export type Coherence = z.infer<typeof coherenceSchema>;

const summary = z.object({
  meses: z.number().int(),
  ventas: z.record(z.string(), money),
  ventas_total: money,
  gastos_fijos: z.record(z.string(), money),
  puestos: z.record(z.string(), money),
});
export type PlanSummary = z.infer<typeof summary>;

export const contentSchema = z.object({
  plan_id: z.number().int(),
  revision: z.number().int(),
  es_mio: z.boolean(),
  contenido: planContent.nullable(),
  origenes: origins,
  pasos: z.array(z.number().int()),
  coherencia: coherenceSchema.nullable(),
  resumen: summary.optional(),
  avisos_de_odoo: z.array(z.string()).optional(),
  fiable: z.boolean().optional(),
});
export type PlanContentResponse = z.infer<typeof contentSchema>;

export const referenceSchema = z.object({
  plan: planContent,
  origen: z.record(z.string(), z.string()),
  avisos: z.array(z.string()),
  fiable: z.boolean(),
  corte: z.string(),
  resumen: summary,
  proveedores_principales: z.array(z.object({ nombre: z.string(), compras: money })),
});
export type Reference = z.infer<typeof referenceSchema>;

/** Lo que la franja y el resumen leen de la simulación del motor. */
export const simulationSchema = z.object({
  meses: z.array(z.string()),
  pyg_totales: z.object({ ventas: money, coste_ventas: money, margen_bruto: money, personal: money, gastos_fijos: money, resultado: money }),
  indicadores: z.object({
    ventas_total: money,
    resultado_total: money,
    margen_bruto_pct: money.nullable(),
    caja_final: money,
    caja_minima: z.object({ importe: money, mes: z.string() }),
    meses_en_deficit: z.array(z.string()),
    punto_de_equilibrio: z.object({ evaluable: z.boolean(), motivo: z.string().optional(), ventas_mensuales_necesarias: money.optional(), ventas_mensuales_medias: money.optional() }),
  }),
  alertas: z.array(z.object({ codigo: z.string(), texto: z.string() })),
});
export type Simulation = z.infer<typeof simulationSchema>;

export const previewSchema = z.object({ simulacion: simulationSchema, coherencia: coherenceSchema });
export type Preview = z.infer<typeof previewSchema>;

// ---------------------------------------------------------------------------------- números

/** Porcentaje escrito a mano («12», «12,5», «-3.25») a texto decimal con hasta cuatro decimales. */
export function parsePercent(raw: string): { ok: true; value: string | null } | { ok: false; error: string } {
  const text = raw.trim().replace(/\s|%/g, "");
  if (text === "") return { ok: true, value: null };
  if (!/^-?\d{1,4}([.,]\d{1,4})?$/.test(text)) return { ok: false, error: `«${raw.trim()}» no es un porcentaje válido. Escribe, por ejemplo, 12 o 12,5.` };
  return { ok: true, value: text.replace(",", ".") };
}

/** Número entero positivo («3», «60»). */
export function parseCount(raw: string, min = 1): { ok: true; value: number | null } | { ok: false; error: string } {
  const text = raw.trim();
  if (text === "") return { ok: true, value: null };
  if (!/^\d{1,6}$/.test(text) || Number(text) < min) return { ok: false, error: `Escribe un número entero de ${min} en adelante.` };
  return { ok: true, value: Number(text) };
}

/** «12000.00» -> «12.000 €» sin pasar por coma flotante del lado del usuario: solo se le da formato. */
export const showMoney = (value: string): string => formatEuros(value);

/** Texto decimal del motor a lo que se escribe en un campo («12.5» -> «12,5»). */
export function percentInput(value: string | undefined): string {
  if (value === undefined) return "";
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "").replace(".", ",") : value;
}

// ------------------------------------------------------------------------------------ borrador

let counter = 0;
/** Identificador de un elemento nuevo: minúsculas, números y guion bajo (lo que pide el motor). */
export function newId(prefix: string, taken: readonly string[]): string {
  let id: string;
  do id = `${prefix}_${Date.now().toString(36).slice(-4)}${(counter++).toString(36)}`;
  while (taken.includes(id));
  return id;
}

export const EMPTY_SALES_LINE = (id: string): SalesLine => ({ id, nombre: "", metodo: "importe", importe_mensual: "0.00", crecimiento_mensual_pct: "0" });
export const EMPTY_POSITION = (id: string): Position => ({ id, nombre: "", personas: 1, sueldo_bruto_anual: "0.00", pagas: 12, coste_empresa_pct: "0", desde_mes: 1 });
export const EMPTY_COST = (id: string): FixedCost => ({ id, nombre: "", importe_mensual: "0.00", subida_anual_pct: "0", desde_mes: 1 });

/** Plan sin nada, con el periodo de la cabecera: lo que se rellena desde cero. */
export function blankPlan(period: Pick<PlanContent, "anio" | "mes_inicio" | "horizonte">): PlanContent {
  return { ...period, ventas: [], puestos: [], gastos_fijos: [], dias_cobro: "0", dias_pago: "0", caja_inicial: "0.00", clientes_inicial: "0.00", proveedores_inicial: "0.00", tipo_impuesto_pct: "0", capex: [], prestamos: [] };
}

/** Origen de un elemento: el suyo, el de su bloque en Odoo o, si no hay, el del usuario. */
export function originOf(map: Record<string, Origin>, key: string, block?: string): Origin {
  return map[key] ?? (block ? map[block] : undefined) ?? "usuario";
}

export const ORIGIN_LABELS: Record<Origin, string> = { odoo: "De Odoo", usuario: "Tuya", sugerido: "Sugerida" };

/** Lo que se manda al motor: el plan tal cual, sin campos vacíos que el modelo rechazaría. */
export function toPlanJson(plan: PlanContent): Record<string, unknown> {
  const clean = <T extends Record<string, unknown>>(item: T): Partial<T> => Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined && v !== "")) as Partial<T>;
  return { ...plan, ventas: plan.ventas.map(clean), puestos: plan.puestos.map(clean), gastos_fijos: plan.gastos_fijos.map(clean), capex: plan.capex.map(clean), prestamos: plan.prestamos.map(clean) };
}

/** Un plan se puede enseñar en la franja cuando ninguna parte rellenada tiene el nombre vacío. */
export function nameless(plan: PlanContent): string | null {
  const blanks: [string, { nombre: string }[]][] = [["una línea de ventas", plan.ventas], ["un puesto", plan.puestos], ["un gasto fijo", plan.gastos_fijos], ["una inversión", plan.capex], ["un préstamo", plan.prestamos]];
  for (const [what, items] of blanks) if (items.some((item) => item.nombre.trim() === "")) return `Ponle nombre a ${what}.`;
  return null;
}

// -------------------------------------------------------------------------------------- pasos

export type StepId = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type StepInfo = {
  id: StepId;
  title: string;
  question: string;
  why: string;
  example: string;
  /** Lo que pasa si dice «no lo sé». */
  unknown: string;
};

export const STEPS: StepInfo[] = [
  { id: 1, title: "Tu empresa", question: "¿Qué empresa y qué periodo vas a planificar?", why: "El plan es una película mes a mes: necesita saber de qué mes a qué mes y de qué empresa partir.", example: "Un plan de 12 meses que empieza en enero de 2027.", unknown: "Parte de lo que ha hecho tu empresa en los últimos 12 meses y ya lo ajustarás en los pasos siguientes." },
  { id: 2, title: "Lo que vendes", question: "¿Cuánto vas a vender?", why: "Todo lo demás depende de las ventas: de ellas salen lo que compras, lo que cobras y lo que te queda.", example: "Una línea «Servicios» con 8.000 € al mes, o 40 unidades de «Producto A» a 120 €.", unknown: "Se usa lo que vendiste el año pasado, mes a mes. Es un punto de partida sensato, pero no sabe si vas a crecer o a perder clientes." },
  { id: 3, title: "Lo que te cuesta vender", question: "¿Cuánto te cuesta comprar o producir lo que vendes?", why: "La diferencia entre lo que vendes y lo que te cuesta venderlo es tu margen: lo que queda para pagar el equipo y los gastos.", example: "Si por cada 100 € que vendes gastas 60 € en compras, tu coste es el 60 %.", unknown: "Se usa el coste real del año pasado. Si has cambiado de proveedores o de precios, no lo sabe." },
  { id: 4, title: "Tu equipo", question: "¿Quién trabaja en tu empresa y cuánto cuesta?", why: "El personal suele ser el mayor gasto. Con puestos separados puedes probar contratar a alguien o que alguien se vaya.", example: "2 personas como «Comercial» con 28.000 € brutos al año cada una, 14 pagas y un 30 % de coste de empresa.", unknown: "Parte del coste total de personal del año pasado, como un solo puesto. Funciona para el resultado, pero no podrás probar altas ni bajas por puesto." },
  { id: 5, title: "Tus gastos fijos", question: "¿Qué pagas cada mes, vendas lo que vendas?", why: "Son los gastos que no bajan aunque vendas menos: el alquiler, los seguros, la asesoría… Si falta alguno, el resultado sale mejor de lo que será.", example: "Alquiler del local 900 € al mes; seguros 150 € al mes; asesoría 200 € al mes.", unknown: "Se usan los gastos reales agrupados por cuenta del año pasado." },
  { id: 6, title: "Inversiones y préstamos", question: "¿Vas a comprar algo importante o pedir un préstamo?", why: "Una compra grande se paga de golpe y baja la caja; un préstamo sube la caja hoy y se devuelve después, con intereses. Este paso es opcional.", example: "Una furgoneta de 30.000 € en junio; un préstamo de 50.000 € al 5 % a 5 años.", unknown: "Si no lo sabes, déjalo vacío: puedes probarlo después en el laboratorio sin tocar tu plan." },
  { id: 7, title: "Cobros y pagos", question: "¿Cuánto tardan en pagarte y cuánto tardas tú en pagar? ¿Con cuánto dinero partes?", why: "Vender no es cobrar: si tus clientes tardan mucho en pagar, puedes quedarte sin caja aunque ganes dinero.", example: "Cobras a 45 días, pagas a 30 y tienes 20.000 € en el banco.", unknown: "Los días se calculan a partir de lo que te deben y lo que debes hoy en Odoo; la caja es el saldo de tus cuentas." },
];

export const stepOf = (id: number): StepInfo | undefined => STEPS.find((step) => step.id === id);

// ----------------------------------------------------------------------------------- glosario

export type Term = { id: string; term: string; meaning: string; example: string };

export const GLOSSARY: Term[] = [
  { id: "margen", term: "Margen bruto", meaning: "Lo que te queda de cada venta después de pagar lo que te cuesta producirla o comprarla. Con él pagas el equipo y los gastos.", example: "Vendes por 100 € algo que te costó 60 €: tu margen bruto es de 40 €, el 40 %." },
  { id: "coste-ventas", term: "Coste de ventas", meaning: "Lo que gastas en comprar o producir lo que vendes. Sube y baja con las ventas.", example: "Si compras mercancía por 60.000 € para vender 100.000 €, tu coste de ventas es el 60 %." },
  { id: "gastos-fijos", term: "Gastos fijos", meaning: "Lo que pagas cada mes aunque vendas menos: alquiler, seguros, suministros, asesoría…", example: "900 € de alquiler al mes son 10.800 € al año, vendas mucho o poco." },
  { id: "coste-empresa", term: "Coste de empresa", meaning: "Lo que cuesta de verdad una persona: su sueldo bruto más lo que pagas por ella a la Seguridad Social.", example: "Un sueldo bruto de 20.000 € con un 30 % de coste de empresa cuesta 26.000 € al año." },
  { id: "pagas", term: "Pagas", meaning: "En cuántas partes se paga el sueldo del año. Con 14 pagas hay dos extras (junio y diciembre).", example: "24.000 € al año en 12 pagas son 2.000 € al mes; en 14 pagas, 1.714 € al mes y dos pagas extra." },
  { id: "resultado", term: "Resultado", meaning: "Lo que ganas (o pierdes) después de pagar costes, equipo, gastos e impuesto.", example: "Vendes 100.000 €, gastas 90.000 € en total y el impuesto es de 2.500 €: tu resultado es de 7.500 €." },
  { id: "caja", term: "Caja", meaning: "El dinero que hay en el banco. No es lo mismo que el resultado: puedes ganar dinero y quedarte sin caja si cobras tarde.", example: "Vendes 10.000 € en marzo pero te pagan en mayo: en marzo ganas, pero no tienes ese dinero." },
  { id: "caja-minima", term: "Caja mínima", meaning: "El mes en que menos dinero tienes en el banco. Si es negativa, te quedarías sin dinero y habría que financiarlo.", example: "Si en agosto bajas a 12.400 €, esa es tu caja mínima; si bajas a −5.000 €, necesitas 5.000 € más." },
  { id: "equilibrio", term: "Punto de equilibrio", meaning: "Lo que tienes que vender al mes para no perder dinero: con ello el margen cubre el equipo y los gastos fijos.", example: "Si pagas 8.000 € al mes de equipo y gastos y tu margen es del 40 %, necesitas vender 20.000 € al mes." },
  { id: "dias-cobro", term: "Días de cobro", meaning: "Cuántos días tardan, de media, tus clientes en pagarte desde que les vendes.", example: "45 días de cobro: lo que vendes hoy lo cobras dentro de mes y medio." },
  { id: "dias-pago", term: "Días de pago", meaning: "Cuántos días tardas tú en pagar a tus proveedores. Más días de pago dan más aire a tu caja.", example: "30 días de pago: lo que compras hoy lo pagas dentro de un mes." },
  { id: "inversion", term: "Inversión", meaning: "Una compra grande que dura años (una máquina, un vehículo, una reforma). Se paga de golpe y se reparte como gasto durante su vida útil.", example: "Una furgoneta de 30.000 € que dura 5 años se paga en el mes de la compra y se reparte a 500 € al mes." },
  { id: "prestamo", term: "Préstamo", meaning: "Dinero que te prestan y devuelves con intereses. Sube la caja el día que lo recibes y la baja con cada cuota.", example: "Pides 50.000 € al 5 % a 5 años: recibes 50.000 € y devuelves unos 943 € al mes." },
  { id: "carencia", term: "Carencia", meaning: "Meses al principio de un préstamo en los que solo pagas intereses y aún no devuelves lo prestado.", example: "Con 6 meses de carencia, durante medio año pagas solo intereses." },
];

export const termOf = (id: string): Term | undefined => GLOSSARY.find((entry) => entry.id === id);

// ------------------------------------------------------------------------------------ resumen

/**
 * Las frases del resumen: plantillas fijas rellenadas con cifras del motor. Hasta cinco, en un
 * lenguaje que no pide saber de finanzas.
 */
export function summarySentences(sim: Simulation, horizon: number): string[] {
  const { indicadores: ind, pyg_totales: totals } = sim;
  const result = Number(ind.resultado_total);
  const sentences: string[] = [];
  sentences.push(result === 0 ? `Con este plan ni ganas ni pierdes en ${horizon} meses.` : `Con este plan ${result > 0 ? "ganas" : "pierdes"} ${formatEuros(Math.abs(result))} en ${horizon} meses.`);
  sentences.push(ind.margen_bruto_pct ? `Vendes ${formatEuros(ind.ventas_total)} y te quedas con un ${Number(ind.margen_bruto_pct).toLocaleString("es-ES", { maximumFractionDigits: 1 })} % de margen bruto, antes de pagar equipo y gastos.` : `Vendes ${formatEuros(ind.ventas_total)}, pero no hay margen con el que pagar el equipo y los gastos.`);
  sentences.push(`El personal cuesta ${formatEuros(totals.personal)} y los gastos fijos ${formatEuros(totals.gastos_fijos)} en esos ${horizon} meses.`);
  sentences.push(ind.meses_en_deficit.length > 0 ? `Ojo con la caja: queda en negativo desde ${formatMonth(ind.meses_en_deficit[0] as string)} y llega a ${formatEuros(ind.caja_minima.importe)} en ${formatMonth(ind.caja_minima.mes)}.` : `El mes más justo de caja es ${formatMonth(ind.caja_minima.mes)}, con ${formatEuros(ind.caja_minima.importe)}; no hay meses sin dinero.`);
  const eq = ind.punto_de_equilibrio;
  sentences.push(eq.evaluable ? `Para no perder dinero necesitas vender ${formatEuros(eq.ventas_mensuales_necesarias ?? "0")} al mes y vendes ${formatEuros(eq.ventas_mensuales_medias ?? "0")}.` : `No se puede calcular tu punto de equilibrio: ${(eq.motivo ?? "faltan datos").replace(/\.$/, "")}.`);
  return sentences;
}

/** Atajo para probar importes en pruebas y formularios: «1.234,56» -> «1234.56», o `null` si no vale. */
export function amountOrNull(raw: string): string | null {
  const parsed = parseAmount(raw);
  return parsed.ok ? parsed.value : null;
}

// ------------------------------------------------------------------------------- periodo y Odoo

/** Los meses del plan («2027-01», «2027-02»…) a partir de su año, mes de inicio y duración. */
export function planMonths(period: Pick<PlanContent, "anio" | "mes_inicio" | "horizonte">): string[] {
  return Array.from({ length: period.horizonte }, (_, i) => {
    const index = period.mes_inicio - 1 + i;
    return `${period.anio + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
  });
}

/**
 * «No lo sé» / «volver al dato real»: el paso vuelve a lo que dice Odoo, con su origen. El coste de las
 * líneas de venta (paso 3) solo toca las líneas que existen también en Odoo. La inversión y los
 * préstamos (paso 6) no tienen dato real: vuelven a vacío.
 */
export function resetStepToOdoo(step: StepId, plan: PlanContent, map: Record<string, Origin>, ref: Reference): { plan: PlanContent; origenes: Record<string, Origin> } {
  const real = ref.plan;
  const realOrigin = (key: string): Origin => (ref.origen[key] === "sugerido" ? "sugerido" : "odoo");
  const next: Record<string, Origin> = { ...map };
  const drop = (prefix: string) => {
    for (const key of Object.keys(next)) if (key === prefix || key.startsWith(`${prefix}.`)) delete next[key];
  };
  switch (step) {
    case 2: {
      drop("ventas");
      for (const line of real.ventas) next[`ventas.${line.id}`] = realOrigin(`ventas.${line.id}`);
      return { plan: { ...plan, ventas: real.ventas }, origenes: next };
    }
    case 3: {
      const ventas = plan.ventas.map((line) => {
        const original = real.ventas.find((r) => r.id === line.id);
        if (!original) return line;
        const { coste_pct, coste_unitario, proveedor, ...rest } = line;
        void coste_pct;
        void coste_unitario;
        void proveedor;
        return { ...rest, ...(original.coste_pct !== undefined ? { coste_pct: original.coste_pct } : {}), ...(original.coste_unitario !== undefined ? { coste_unitario: original.coste_unitario } : {}), ...(original.proveedor ? { proveedor: original.proveedor } : {}) };
      });
      return { plan: { ...plan, ventas }, origenes: next };
    }
    case 4:
      drop("puestos");
      next.personal = realOrigin("personal");
      return { plan: { ...plan, puestos: real.puestos }, origenes: next };
    case 5:
      drop("gastos_fijos");
      next.gastos_fijos = realOrigin("gastos_fijos");
      return { plan: { ...plan, gastos_fijos: real.gastos_fijos }, origenes: next };
    case 6:
      return { plan: { ...plan, capex: [], prestamos: [] }, origenes: next };
    case 7:
      for (const key of ["dias_cobro", "dias_pago", "caja_inicial", "clientes_inicial", "proveedores_inicial", "tipo_impuesto_pct"] as const) next[key] = realOrigin(key);
      return { plan: { ...plan, dias_cobro: real.dias_cobro, dias_pago: real.dias_pago, caja_inicial: real.caja_inicial, clientes_inicial: real.clientes_inicial, proveedores_inicial: real.proveedores_inicial, tipo_impuesto_pct: real.tipo_impuesto_pct }, origenes: next };
    default:
      return { plan, origenes: next };
  }
}
