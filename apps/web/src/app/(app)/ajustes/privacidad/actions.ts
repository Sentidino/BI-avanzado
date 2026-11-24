"use server";

import { revalidatePath } from "next/cache";

import { signOut } from "@/auth";
import { audit } from "@/lib/audit";
import { EngineError } from "@/lib/engine";
import { validEmail } from "@/lib/privacy";
import { clientIp } from "@/lib/request";
import { hasRole } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { deleteTenantData, privacyContacts, saveClientContact, saveProcessorContact } from "@/lib/tenant-data";

export type PrivacyState = { ok: boolean; message: string | null };

function email(form: FormData, name: string): string | null | false {
  const value = String(form.get(name) ?? "").trim();
  if (!value) return null;
  return validEmail(value) ? value.toLowerCase() : false;
}

export async function saveContacts(_previous: PrivacyState, form: FormData): Promise<PrivacyState> {
  const user = await requireRole("cliente_admin");
  const client = email(form, "cliente");
  if (client === false) return { ok: false, message: "El correo del cliente no es válido." };
  await saveClientContact(user.tenantId, client);
  // El contacto de Sentidiño como encargado solo lo cambia Sentidiño.
  let processor: string | null | false | undefined;
  if (hasRole(user.role, "sentidino_admin") && form.has("sentidino")) {
    processor = email(form, "sentidino");
    if (processor === false) return { ok: false, message: "El correo de Sentidiño no es válido." };
    await saveProcessorContact(user.tenantId, processor);
  }
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: "privacidad.contactos",
    entity: "tenant",
    entityId: user.tenantId,
    detail: { cliente: client, ...(processor !== undefined ? { sentidino: processor } : {}) },
    ip: await clientIp(),
  });
  revalidatePath("/ajustes/privacidad");
  revalidatePath("/privacidad");
  return { ok: true, message: "Contactos guardados." };
}

export async function deleteEverything(_previous: PrivacyState, form: FormData): Promise<PrivacyState> {
  // Borrar un cliente entero es cosa de Sentidiño, al terminar el contrato.
  const user = await requireRole("sentidino_admin");
  const confirmation = String(form.get("confirmacion") ?? "");
  const contacts = await privacyContacts(user.tenantId);
  if (!contacts || confirmation.trim() !== contacts.cliente) {
    return { ok: false, message: "Escribe el nombre del cliente exactamente como aparece." };
  }
  try {
    await deleteTenantData(user.tenantId, confirmation);
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, message: error.message };
    throw error;
  }
  // El registro de auditoría también se ha borrado: queda constancia en el registro de Vercel.
  console.info(`Cliente borrado por completo a petición de un administrador de Sentidiño (${new Date().toISOString()}).`);
  await signOut({ redirectTo: "/login" });
  return { ok: true, message: null };
}
