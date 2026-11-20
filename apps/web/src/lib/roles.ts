export const ROLES = ["sentidino_admin", "cliente_admin", "lector"] as const;

export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  sentidino_admin: "Administrador de Sentidiño",
  cliente_admin: "Administrador del cliente",
  lector: "Lector",
};

/** Cada rol incluye los permisos de los que tiene por debajo. */
const LEVEL: Record<Role, number> = {
  lector: 1,
  cliente_admin: 2,
  sentidino_admin: 3,
};

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** ¿El rol `role` alcanza el nivel mínimo `minimum`? */
export function hasRole(role: Role, minimum: Role): boolean {
  return LEVEL[role] >= LEVEL[minimum];
}
