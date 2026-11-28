"use server";

import { z } from "zod";

import { EngineError, failureCause } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";
import { getCurrentUser } from "@/lib/session";
import { compareSimScenarios, deleteSimScenario, listSimScenarios, quickSimScenarios, saveSimScenario } from "@/lib/simulador";
import { MAX_EVENTS } from "@/lib/simulador-lab";
import { checkName, MAX_COMPARE, MAX_MARGIN, MIN_COMPARE, MIN_MARGIN, type Compare, type ScenarioList } from "@/lib/simulador-scenarios";

/**
 * Escenarios guardados del laboratorio (SIM-6b-b). Cada acción exige el módulo del simulador y
 * trabaja con el usuario de la sesión; el motor decide quién ve y quién cambia (solo el dueño del
 * plan guarda y borra) y qué palancas valen. Aquí no se calcula nada.
 */
export type ScenarioResult<T> = { ok: true; data: T } | { ok: false; error: string };

const planId = z.number().int().positive();

async function run<T>(work: (tenantId: string, userId: string) => Promise<T>, what: string): Promise<ScenarioResult<T>> {
  try {
    // Sin el módulo (o con ámbito de cartera comercial) no hay escenarios, y se dice sin romper la página.
    await requireModuleData("simulador");
    const user = await getCurrentUser();
    return { ok: true, data: await work(user.tenantId, user.id) };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, error: error.message };
    return { ok: false, error: `No se ha podido ${what} (${failureCause(error)}).` };
  }
}

const save = z.object({ id: planId, nombre: z.string().max(400), palancas: z.record(z.string(), z.unknown()) });

/** Guarda las palancas actuales con un nombre y devuelve la lista actualizada. */
export async function saveScenarioAction(raw: unknown): Promise<ScenarioResult<ScenarioList>> {
  const parsed = save.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "No se ha podido guardar: faltan datos del escenario." };
  const { id, nombre, palancas } = parsed.data;
  const nameError = checkName(nombre);
  const tooBig = JSON.stringify(palancas).length > 20_000 || (Array.isArray(palancas.sucesos) && palancas.sucesos.length > MAX_EVENTS);
  if (nameError) return { ok: false, error: nameError };
  if (tooBig) return { ok: false, error: "Hay una palanca fuera de rango. Restablece el grupo que acabas de tocar." };
  return run(async (tenantId, userId) => {
    await saveSimScenario(tenantId, userId, id, nombre, palancas);
    return listSimScenarios(tenantId, userId, id);
  }, "guardar el escenario");
}

const quick = z.object({ id: planId, margen: z.number().min(MIN_MARGIN).max(MAX_MARGIN) });

/** Crea prudente, base y optimista con el margen de volumen elegido. */
export async function quickScenariosAction(raw: unknown): Promise<ScenarioResult<ScenarioList>> {
  const parsed = quick.safeParse(raw);
  if (!parsed.success) return { ok: false, error: `El margen tiene que estar entre el ${MIN_MARGIN} % y el ${MAX_MARGIN} %.` };
  return run((tenantId, userId) => quickSimScenarios(tenantId, userId, parsed.data.id, parsed.data.margen.toFixed(1)), "crear los escenarios");
}

const remove = z.object({ id: planId, escenario: z.number().int().positive() });

/** Borra un escenario y devuelve la lista actualizada. */
export async function deleteScenarioAction(raw: unknown): Promise<ScenarioResult<ScenarioList>> {
  const parsed = remove.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "No se ha podido borrar el escenario." };
  return run(async (tenantId, userId) => {
    await deleteSimScenario(tenantId, userId, parsed.data.escenario);
    return listSimScenarios(tenantId, userId, parsed.data.id);
  }, "borrar el escenario");
}

const compare = z.object({ ids: z.array(z.number().int().positive()).min(MIN_COMPARE).max(MAX_COMPARE) });

/** Compara de 2 a 3 escenarios del mismo plan; el motor los recalcula con el plan actual. */
export async function compareScenariosAction(raw: unknown): Promise<ScenarioResult<Compare>> {
  const parsed = compare.safeParse(raw);
  if (!parsed.success || new Set(parsed.data.ids).size !== parsed.data.ids.length) return { ok: false, error: `Elige entre ${MIN_COMPARE} y ${MAX_COMPARE} escenarios distintos para compararlos.` };
  return run((tenantId, userId) => compareSimScenarios(tenantId, userId, parsed.data.ids), "comparar los escenarios");
}
