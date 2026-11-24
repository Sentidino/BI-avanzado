"use server";

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { clientIp } from "@/lib/request";
import { requireRole } from "@/lib/session";
import { saveTargets, type TargetEntry } from "@/lib/targets";
import { monthsOf, parseAmount } from "@/lib/targets-format";

export type TargetsState = { ok: boolean; message: string } | null;

export async function saveTargetsAction(_previous: TargetsState, form: FormData): Promise<TargetsState> {
  const user = await requireRole("cliente_admin");
  const year = Number(form.get("anio"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return { ok: false, message: "El año no es válido." };
  const months = new Set(monthsOf(year));
  const entries: TargetEntry[] = [];
  for (const [key, raw] of form.entries()) {
    const match = /^t:(\d{1,18}):(\d{4}-\d{2}-01)$/.exec(key);
    if (!match || typeof raw !== "string" || !months.has(match[2]!)) continue;
    const parsed = parseAmount(raw);
    if (!parsed.ok) return { ok: false, message: parsed.error };
    entries.push({ comercial: Number(match[1]), mes: match[2]!, importe: parsed.value });
  }
  const saved = await saveTargets(user.tenantId, user.id, year, entries);
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "objetivos.guardados",
    entity: "tenant",
    entityId: user.tenantId,
    detail: { anio: year, objetivos: saved },
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/objetivos");
  return { ok: true, message: `Objetivos de ${year} guardados.` };
}
