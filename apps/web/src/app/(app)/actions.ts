"use server";

import { cookies } from "next/headers";

import { signOut } from "@/auth";
import { listCompanies } from "@/lib/company";
import { COMPANY_COOKIE, isValidChoice } from "@/lib/company-choice";
import { getCurrentUser } from "@/lib/session";

export async function logout(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}

/**
 * Cambia la empresa que se está mirando. Es una preferencia de vista (no un permiso): se guarda
 * en una cookie del navegador y solo admite empresas que existen en los datos del cliente.
 */
export async function chooseCompany(value: string): Promise<void> {
  const user = await getCurrentUser();
  const companies = await listCompanies(user.tenantId);
  if (!isValidChoice(value, companies)) return;
  // No se invalida ninguna caché: las cifras se piden en cada visita leyendo esta cookie, y quien
  // llama refresca la pantalla. Invalidar todo obligaría a regenerar páginas que no dependen de esto.
  (await cookies()).set(COMPANY_COOKIE, value, { path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 365 });
}
