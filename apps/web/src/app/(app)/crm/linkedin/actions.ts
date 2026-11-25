"use server";

import Anthropic from "@anthropic-ai/sdk";
import { revalidatePath } from "next/cache";

import { EMPTY_USAGE } from "@/lib/assistant/pricing";
import { dailyLimit, logQuestion, questionsToday } from "@/lib/assistant/usage";
import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { chooseDraft, generateDrafts, linkedinCall, listAuthors, markDraft, saveAuthor, saveDrafts, screenTexts } from "@/lib/linkedin";
import { checkInput, inputSchema, isLinkedinUrl } from "@/lib/linkedin-check";
import { hasRole } from "@/lib/roles";
import { clientIp } from "@/lib/request";
import { requireModuleData } from "@/lib/scope";
import { getCurrentUser } from "@/lib/session";

const PATH = "/crm/linkedin";
export type ActionResult = { ok: true; id?: number; message?: string } | { ok: false; message: string; errores?: string[] };

async function crmUser() {
  const user = await getCurrentUser();
  await requireModuleData("crm");
  return user;
}

/** Genera tres borradores. Claude solo se llama al pulsar el botón, y nunca con nombres del CRM. */
export async function generateAction(raw: unknown): Promise<ActionResult> {
  let user;
  try {
    user = await crmUser();
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: "Revisa el formulario: falta algún dato o es demasiado largo.", errores: parsed.error.issues.slice(0, 6).map((i) => `${i.path.join(".")}: ${i.message}`) };
  const input = parsed.data;
  const inputErrors = checkInput(input);
  if (inputErrors.length) return { ok: false, message: "Antes de enviar nada a Claude, corrige esto:", errores: inputErrors };
  const author = (await listAuthors(user.tenantId)).find((a) => a.id === input.autor_id);
  if (!author) return { ok: false, message: "Ese autor no existe o está desactivado." };
  if (!process.env.ANTHROPIC_API_KEY || !process.env.CLAUDE_MODEL?.trim()) return { ok: false, message: "El asistente no está configurado: faltan ANTHROPIC_API_KEY o CLAUDE_MODEL." };
  const limit = dailyLimit();
  if ((await questionsToday(user.tenantId, user.id)) >= limit) return { ok: false, message: `Has llegado al límite de ${limit} peticiones al asistente por día.` };

  const started = Date.now();
  const question = `[linkedin] ${input.tema}`;
  try {
    // Nada sale hacia Claude con el nombre de un cliente, una empresa o un contacto del CRM.
    const hits = await screenTexts(user.tenantId, { tema: input.tema, pregunta_mercado: input.pregunta_mercado, hechos: input.hechos, publico: input.publico, sector: input.sector });
    if (hits.length) {
      return {
        ok: false,
        message: "Hay nombres del CRM en el encargo. Generalízalos antes de enviarlo a Claude:",
        errores: hits.map((hit) => `«${hit.termino}» (${hit.tipo}) en ${hit.campo.replace("_", " ")}.`),
      };
    }
    const { call, model } = linkedinCall();
    const result = await generateDrafts({ tenantId: user.tenantId, input, author, model, call });
    await logQuestion({ tenantId: user.tenantId, userId: user.id, question, model, usage: result.usage, costUsd: result.costUsd, toolCalls: result.intentos, outcome: result.ok ? "ok" : "rechazada", durationMs: Date.now() - started });
    await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.linkedin", entity: "linkedin_draft", entityId: String(author.id), detail: { resultado: result.ok ? "ok" : "rechazada", intentos: result.intentos }, ip: await clientIp() });
    if (!result.ok) return { ok: false, message: result.message, errores: result.errores };
    const id = await saveDrafts({ tenantId: user.tenantId, userId: user.id, authorId: author.id, input, output: result.value, model });
    revalidatePath(PATH);
    return { ok: true, id };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    console.error("Generador de LinkedIn:", error instanceof Error ? error.name : error);
    await logQuestion({ tenantId: user.tenantId, userId: user.id, question, model: process.env.CLAUDE_MODEL?.trim() ?? "", usage: EMPTY_USAGE, costUsd: null, toolCalls: 0, outcome: "error", durationMs: Date.now() - started });
    return {
      ok: false,
      message:
        error instanceof Anthropic.AuthenticationError
          ? "La clave de Claude no es válida. Avisa a un administrador."
          : error instanceof Anthropic.RateLimitError
            ? "Claude está recibiendo demasiadas peticiones. Espera un momento y vuelve a intentarlo."
            : "No se han podido generar los borradores. Vuelve a intentarlo en un momento.",
    };
  }
}

/** Elige un borrador y guarda su texto editado (sube la versión si cambia). */
export async function chooseAction(id: number, index: number, texto: string): Promise<ActionResult> {
  const user = await crmUser();
  const clean = texto.trim();
  if (![0, 1, 2].includes(index) || clean.length < 20 || clean.length > 3000) return { ok: false, message: "El texto elegido no es válido." };
  const hits = await screenTexts(user.tenantId, { texto: clean });
  if (hits.length) return { ok: false, message: `El texto nombra a «${hits[0]!.termino}» (${hits[0]!.tipo}). Generalízalo antes de guardarlo.` };
  if (!(await chooseDraft(user.tenantId, id, index, clean))) return { ok: false, message: "No se encuentra el borrador." };
  revalidatePath(PATH);
  return { ok: true, message: "Guardado y copiado. Publícalo desde LinkedIn: la app no publica." };
}

/** Después de publicar en LinkedIn: guarda el enlace público y la campaña para medir. */
export async function publishAction(id: number, enlace: string, campana: string): Promise<ActionResult> {
  const user = await crmUser();
  if (!isLinkedinUrl(enlace.trim())) return { ok: false, message: "Pega el enlace público de la publicación (https://www.linkedin.com/…)." };
  const ok = await markDraft(user.tenantId, id, { estado: "publicado", enlace: enlace.trim().slice(0, 500), campana: campana.trim().slice(0, 120) || null });
  if (!ok) return { ok: false, message: "Elige primero un borrador." };
  revalidatePath(PATH);
  return { ok: true, message: "Marcada como publicada." };
}

export async function discardAction(id: number): Promise<ActionResult> {
  const user = await crmUser();
  if (!(await markDraft(user.tenantId, id, { estado: "descartado" }))) return { ok: false, message: "No se encuentra el borrador." };
  revalidatePath(PATH);
  return { ok: true, message: "Descartado." };
}

/** Autores: solo la administración del cliente. */
export async function saveAuthorAction(raw: { id?: number; nombre: string; tipo: string; voz: string; activo: boolean }): Promise<ActionResult> {
  const user = await crmUser();
  if (!hasRole(user.role, "cliente_admin")) return { ok: false, message: "Los autores los configura la administración." };
  const nombre = String(raw.nombre ?? "").trim();
  const voz = String(raw.voz ?? "").trim();
  if (nombre.length < 2 || nombre.length > 120) return { ok: false, message: "Escribe el nombre del autor." };
  if (raw.tipo !== "persona" && raw.tipo !== "empresa") return { ok: false, message: "Elige si es una persona o la página de la empresa." };
  if (voz.length > 1000) return { ok: false, message: "La descripción de la voz es demasiado larga." };
  await saveAuthor(user.tenantId, { id: raw.id && Number.isInteger(raw.id) ? raw.id : undefined, nombre, tipo: raw.tipo, voz, activo: raw.activo !== false });
  await audit({ tenantId: user.tenantId, userId: user.id, action: "crm.linkedin.autor", entity: "linkedin_author", entityId: raw.id ? String(raw.id) : nombre, detail: { tipo: raw.tipo, activo: raw.activo !== false }, ip: await clientIp() });
  revalidatePath(PATH);
  return { ok: true, message: "Autor guardado." };
}
