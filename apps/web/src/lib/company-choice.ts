/**
 * Qué empresa se está mirando, sin acceso a datos. Con varias empresas en Odoo la app enseña
 * UNA cada vez: sumar empresas sin eliminar las operaciones entre ellas (y quizá en monedas
 * distintas) da cifras que no son de nadie. «Todas» existe, pero hay que pedirla.
 */
export const COMPANY_COOKIE = "empresa";
export const ALL_COMPANIES = "todas";

export type Company = { id: number; nombre: string };

export type CompanyChoice = {
  companies: Company[];
  /** Empresa cuyos datos se enseñan; null si solo hay una o si se ha pedido «todas». */
  selected: number | null;
  /** Lo que marca el selector: un id o «todas». */
  value: string;
};

/**
 * Resuelve la selección guardada. Un valor desconocido (empresa borrada, cookie manipulada) no
 * vale: se vuelve a la empresa por defecto, la de identificador más bajo, que en Odoo es la principal.
 */
export function resolveCompany(stored: string | undefined, companies: Company[]): CompanyChoice {
  if (companies.length <= 1) return { companies, selected: null, value: ALL_COMPANIES };
  if (stored === ALL_COMPANIES) return { companies, selected: null, value: ALL_COMPANIES };
  const wanted = stored && /^\d{1,9}$/.test(stored) ? Number(stored) : null;
  const found = companies.find((company) => company.id === wanted) ?? [...companies].sort((a, b) => a.id - b.id)[0]!;
  return { companies, selected: found.id, value: String(found.id) };
}

/** Valor que se puede guardar: «todas» o el id de una empresa existente. */
export function isValidChoice(value: string, companies: Company[]): boolean {
  return value === ALL_COMPANIES || companies.some((company) => String(company.id) === value);
}
