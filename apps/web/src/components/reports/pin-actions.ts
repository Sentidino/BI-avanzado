"use server";

import { revalidatePath } from "next/cache";

import { isPinnable, MAX_PINS, MY_DASHBOARD, parsePinKey, pinKey, resolvePins } from "@/lib/dashboard-pins";
import { addPin, listPins, removePins } from "@/lib/dashboard-pins-store";
import { getReport } from "@/lib/reports/store";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

export type PinResult = { ok: boolean; message: string; pinned?: boolean };

/** Rutas desde las que se puede pedir el cambio: solo páginas propias de la app, nunca una URL libre. */
const safePath = (path: unknown): string => (typeof path === "string" && /^\/[a-z0-9/-]*$/.test(path) ? path : "/mi-dashboard");

function refresh(path: string) {
  revalidatePath(path);
  revalidatePath(`/${MY_DASHBOARD}`);
}

/**
 * Fija o quita un elemento de «Mi dashboard». Al fijar se comprueba en servidor que el módulo, el
 * informe, su rol y el propio elemento existen y se pueden fijar; al quitar, solo que es del usuario.
 */
export async function togglePinAction(key: string, path: string): Promise<PinResult> {
  const user = await getCurrentUser();
  const pin = parsePinKey(key);
  if (!pin) return { ok: false, message: "Ese elemento no se puede fijar." };
  const where = safePath(path);
  const current = await listPins(user.id);
  if (current.some((item) => pinKey(item.slug, item.id) === key)) {
    await removePins(user.id, [pin]);
    refresh(where);
    return { ok: true, message: "Quitado de Mi dashboard.", pinned: false };
  }
  if (!user.modules.includes("finanzas")) return { ok: false, message: "Tu usuario no tiene acceso a Finanzas." };
  const report = await getReport(user.tenantId, pin.slug);
  // Un informe restringido no existe para quien no llega a ese rol.
  if (!report || !hasRole(user.role, report.acceso)) return { ok: false, message: "Ese elemento no existe." };
  const element = report.elementos.find((item) => item.id === pin.id);
  if (!element) return { ok: false, message: "Ese elemento no existe." };
  if (!isPinnable(element)) return { ok: false, message: "Los bloques de BI+ no se pueden fijar: dependen del contexto de su informe." };
  const result = await addPin(user.tenantId, user.id, pin);
  if (result === "full") return { ok: false, message: `Mi dashboard admite hasta ${MAX_PINS} elementos. Quita alguno para añadir otro.` };
  refresh(where);
  return { ok: true, message: "Añadido a Mi dashboard.", pinned: true };
}

/** Quita de «Mi dashboard» los elementos cuyo informe o elemento ya no existe. Se recalcula aquí. */
export async function cleanMissingPinsAction(): Promise<PinResult> {
  const user = await getCurrentUser();
  const pins = await listPins(user.id);
  const slugs = [...new Set(pins.map((pin) => pin.slug))];
  const reports = new Map(await Promise.all(slugs.map(async (slug) => [slug, await getReport(user.tenantId, slug)] as const)));
  const { missing } = resolvePins(pins, reports, (report) => hasRole(user.role, report.acceso));
  const removed = await removePins(user.id, missing);
  refresh(`/${MY_DASHBOARD}`);
  return { ok: true, message: removed ? `Se han quitado ${removed} elementos que ya no existen.` : "No había nada que limpiar." };
}
