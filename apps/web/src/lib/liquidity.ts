import "server-only";

import { z } from "zod";

import { companyChoice } from "@/lib/company";
import { EngineError, engineFetch } from "@/lib/engine";
import { LIQUIDITY_KINDS, type LiquidityInput } from "@/lib/liquidity-forms";
import { requireModuleData, restricted, currentScope } from "@/lib/scope";

/** Importes como texto con dos decimales: solo pasan a número al dibujar. */
const amount = z.string().regex(/^\d+\.\d{2}$/);

const itemSchema = z.object({
  id: z.number(),
  tipo: z.enum(LIQUIDITY_KINDS),
  nombre: z.string(),
  importe: amount,
  dispuesto: amount.nullable(),
  disponible: amount.nullable(),
  elegible: z.boolean().nullable(),
  vigente_desde: z.string(),
  vigente_hasta: z.string().nullable(),
  nota: z.string().nullable(),
  estado: z.enum(["vigente", "futuro", "vencido", "sustituido", "retirado"]),
  creado: z.string(),
  retirado: z.string().nullable(),
});

const overviewSchema = z.object({
  empresa_id: z.number(),
  fecha: z.string(),
  resumen: z.object({
    /** null: nadie ha registrado una reserva. No es cero. */
    reserva: amount.nullable(),
    /** null: no hay ninguna línea vigente. No es cero. */
    lineas_disponible: amount.nullable(),
    lineas: z.number(),
    restringida: amount,
  }),
  datos: z.array(itemSchema),
});

export type LiquidityItem = z.infer<typeof itemSchema>;
export type LiquidityOverview = z.infer<typeof overviewSchema>;

/** Empresa cuyos datos de liquidez se editan, o por qué no se puede saber. */
export type LiquidityCompany = { ok: true; id: number; nombre: string; varias: boolean } | { ok: false; motivo: "sin_empresas" | "elige_empresa" };

function parse(value: unknown): LiquidityOverview {
  const parsed = overviewSchema.safeParse(value);
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto datos de liquidez con formato inesperado.");
  return parsed.data;
}

/** La liquidez es de toda la empresa: no se puede limitar a una cartera comercial. */
async function guard(): Promise<void> {
  await requireModuleData("finanzas");
  if ((await currentScope()).comercial) throw restricted();
}

/**
 * La liquidez es siempre de UNA empresa. Con una sola en Odoo, esa; con varias, la seleccionada en
 * la cabecera. Con «todas» seleccionada no hay a quién atribuir una reserva o una póliza.
 */
export async function liquidityCompany(tenantId: string): Promise<LiquidityCompany> {
  const choice = await companyChoice(tenantId);
  if (choice.companies.length === 0) return { ok: false, motivo: "sin_empresas" };
  if (choice.companies.length === 1) return { ok: true, id: choice.companies[0]!.id, nombre: choice.companies[0]!.nombre, varias: false };
  const selected = choice.companies.find((company) => company.id === choice.selected);
  return selected ? { ok: true, id: selected.id, nombre: selected.nombre, varias: true } : { ok: false, motivo: "elige_empresa" };
}

/** Reserva, líneas de crédito y caja restringida de una empresa: lo vigente hoy y el resto. */
export async function getLiquidity(tenantId: string, companyId: number): Promise<LiquidityOverview> {
  await guard();
  return parse(await engineFetch(`/af2/liquidez?empresa=${companyId}`, { tenantId }));
}

/** Registra un dato. Solo lo llama una acción que ya ha exigido el rol de administración. */
export async function addLiquidityItem(tenantId: string, userId: string, companyId: number, input: LiquidityInput): Promise<number> {
  await guard();
  const created = z.object({ id: z.number() }).safeParse(await engineFetch("/af2/liquidez", { tenantId, method: "POST", body: { ...input, empresa: companyId, user_id: userId } }));
  if (!created.success) throw new EngineError("invalid", "El motor no ha confirmado el dato guardado.");
  return created.data.id;
}

const retiredSchema = z.object({ id: z.number(), tipo: z.enum(LIQUIDITY_KINDS), nombre: z.string(), empresa_id: z.number() });

/** Retira un dato: deja de contar, pero no se borra. Solo desde una acción que ya exigió el rol. */
export async function retireLiquidityItem(tenantId: string, userId: string, id: number): Promise<z.infer<typeof retiredSchema>> {
  await guard();
  const retired = retiredSchema.safeParse(await engineFetch(`/af2/liquidez/${id}/retirar`, { tenantId, method: "POST", body: { user_id: userId } }));
  if (!retired.success) throw new EngineError("invalid", "El motor no ha confirmado la retirada.");
  return retired.data;
}
