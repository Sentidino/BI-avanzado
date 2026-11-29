import "server-only";

import { cookies } from "next/headers";
import { cache } from "react";
import { z } from "zod";

import { COMPANY_COOKIE, resolveCompany, type CompanyChoice } from "@/lib/company-choice";
import { EngineError, engineFetch } from "@/lib/engine";

const companiesSchema = z.array(z.object({ id: z.number(), nombre: z.string(), moneda: z.string().nullable() }));

/** Empresas del cliente. Una lectura por petición. */
export const listCompanies = cache(async (tenantId: string): Promise<{ id: number; nombre: string; moneda: string | null }[]> => {
  const parsed = companiesSchema.safeParse(await engineFetch("/reports/companies", { tenantId }));
  if (!parsed.success) throw new EngineError("invalid", "El motor ha devuelto empresas con formato inesperado.");
  return parsed.data;
});

/**
 * Empresa que está mirando el usuario de la petición. Se aplica en las funciones que hablan con
 * el motor (no en las páginas), así ninguna pantalla ni el asistente mezclan empresas.
 */
export const companyChoice = cache(async (tenantId: string): Promise<CompanyChoice> => {
  const companies = await listCompanies(tenantId);
  const stored = (await cookies()).get(COMPANY_COOKIE)?.value;
  return resolveCompany(stored, companies);
});

/** Atajo: el id de la empresa seleccionada, o null si no hay que filtrar. */
export async function selectedCompany(tenantId: string): Promise<number | null> {
  return (await companyChoice(tenantId)).selected;
}

/** Filtros de una consulta con la empresa seleccionada puesta: manda sobre la que viniera en la petición. */
export async function withCompany<T extends string | number>(tenantId: string, filters: Record<string, T[]> | undefined): Promise<Record<string, T[]> | undefined> {
  const company = await selectedCompany(tenantId);
  if (company === null) return filters;
  return { ...filters, empresa: [company as T] };
}
