"use server";

import { z } from "zod";

import { assumptionsSchema } from "@/lib/cashflow-assumptions";
import { getCashflowReport, type CashflowSimulation } from "@/lib/cashflow";
import { EngineError } from "@/lib/engine";
import { getCurrentUser } from "@/lib/session";

const inputSchema = z.object({
  periodo: z.object({
    desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  empresas: z.array(z.number().int().positive()).max(50),
  supuestos: assumptionsSchema,
});

export type SimulationResult =
  | { ok: true; data: CashflowSimulation }
  | { ok: false; error: string };

/** Recalcula la proyección con otros supuestos. La cuenta la hace el motor, no el navegador. */
export async function simulateCashflow(input: unknown): Promise<SimulationResult> {
  const user = await getCurrentUser();
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Hay un supuesto fuera de rango." };
  try {
    const { informe } = await getCashflowReport(user.tenantId, parsed.data);
    if (!informe) return { ok: false, error: "Todavía no hay datos para proyectar." };
    return {
      ok: true,
      data: { caja: informe.caja, proyeccion: informe.proyeccion, decisiones: informe.decisiones },
    };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, error: error.message };
    throw error;
  }
}
