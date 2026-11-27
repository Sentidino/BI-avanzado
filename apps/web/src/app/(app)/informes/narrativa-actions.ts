"use server";

import { revalidatePath } from "next/cache";

import { EMPTY_USAGE } from "@/lib/assistant/pricing";
import { dailyLimit, logQuestion, questionsToday } from "@/lib/assistant/usage";
import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { loadBiPlusBlocks, outputHash } from "@/lib/reports/bi-plus-blocks";
import { narrate, narrationFailure, narrativeCall } from "@/lib/reports/narrative-ai";
import { buildNarrativePayload } from "@/lib/reports/narrative-check";
import { saveNarrative } from "@/lib/reports/narrative-store";
import type { BiPlusElement } from "@/lib/reports/schema";
import { getReport } from "@/lib/reports/store";
import { clientIp } from "@/lib/request";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

export type NarrativeResult = { ok: true } | { ok: false; message: string };

const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * Redacta la narrativa de un informe de BI+, solo al pedirlo. Los datos se vuelven a cargar aquí
 * con el usuario de la petición y su módulo: no se fía de lo que haya en pantalla. Nada de lo que
 * escribe Claude se guarda sin pasar la verificación.
 */
export async function narrateReportAction(input: { slug: string; desde: string; hasta: string; empresa: number | null }): Promise<NarrativeResult> {
  const user = await getCurrentUser();
  if (!/^[a-z0-9-]{1,60}$/.test(input.slug) || !isDate(input.desde) || !isDate(input.hasta) || input.desde > input.hasta) return { ok: false, message: "Los parámetros del informe no son válidos." };
  if (input.empresa !== null && !(Number.isInteger(input.empresa) && input.empresa > 0)) return { ok: false, message: "La empresa indicada no es válida." };
  if (!user.modules.includes("bi_plus")) return { ok: false, message: "Tu usuario no tiene acceso a Sentidiño BI+." };
  const report = await getReport(user.tenantId, input.slug);
  // Un informe restringido no existe para quien no llega a ese rol.
  if (!report || !hasRole(user.role, report.acceso)) return { ok: false, message: "Informe desconocido." };
  const elements = report.elementos.filter((element): element is BiPlusElement => element.tipo === "bi_plus");
  if (!elements.some((element) => element.bloque === "narrativa")) return { ok: false, message: "Este informe no tiene bloque de narrativa." };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.CLAUDE_MODEL?.trim()) {
    return { ok: false, message: "El asistente no está configurado: faltan ANTHROPIC_API_KEY o CLAUDE_MODEL. Avisa a un administrador." };
  }
  const limit = dailyLimit();
  if ((await questionsToday(user.tenantId, user.id)) >= limit) return { ok: false, message: `Has llegado al límite de ${limit} peticiones al asistente por día.` };

  const scope = { desde: input.desde, hasta: input.hasta, company: input.empresa ?? undefined };
  const started = Date.now();
  const question = `[narrativa ${input.slug}]`;
  try {
    const { blocks, meta } = await loadBiPlusBlocks(user.tenantId, elements, scope, { slug: input.slug });
    const values = [...blocks.values()].filter((block) => block.bloque !== "narrativa");
    // Con un bloque que no se ha podido cargar la narrativa quedaría a medias: no se redacta.
    if (values.some((block) => block.bloque === "error")) return { ok: false, message: "Algún bloque del informe no se ha podido cargar: no se redacta la narrativa con datos incompletos." };
    // Lo restringido no existe para Claude: solo recibe lo que este usuario puede ver.
    const visible = values.filter((block) => block.bloque !== "restringido");
    const { payload, context, hasContent } = buildNarrativePayload({ blocks: visible, scope, meta });
    if (!hasContent) return { ok: false, message: "Este informe no tiene resultados de BI+ sobre los que redactar." };
    const huella = outputHash(new Map([...blocks].filter(([, block]) => block.bloque !== "narrativa")));
    const { call, model } = narrativeCall();
    const result = await narrate({ payload, context, model, call });
    await logQuestion({ tenantId: user.tenantId, userId: user.id, question, model, usage: result.usage, costUsd: result.costUsd, toolCalls: result.intentos, outcome: result.ok ? "ok" : "rechazada", durationMs: Date.now() - started });
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: "informe.narrativa",
      entity: "report",
      entityId: input.slug,
      detail: { resultado: result.ok ? "ok" : "rechazada", intentos: result.intentos, suprimidos: result.ok ? result.value.suprimidos.length : null, huella },
      ip: await clientIp(),
    });
    if (!result.ok) return { ok: false, message: result.message };
    await saveNarrative({ tenantId: user.tenantId, userId: user.id, slug: input.slug, scope, corte: meta.corte, huella, model, content: result.value });
    revalidatePath(`/informes/${input.slug}`);
    return { ok: true };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    console.error("Narrativa de informe con Claude:", error instanceof Error ? error.name : error);
    await logQuestion({ tenantId: user.tenantId, userId: user.id, question, model: process.env.CLAUDE_MODEL?.trim() ?? "", usage: EMPTY_USAGE, costUsd: null, toolCalls: 0, outcome: "error", durationMs: Date.now() - started });
    return { ok: false, message: narrationFailure(error) };
  }
}
