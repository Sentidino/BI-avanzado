import "server-only";

import { audit } from "@/lib/audit";
import { query, transaction } from "@/lib/db";
import { DUMMY_HASH, hashPassword, verifyPassword } from "@/lib/password";
import { CONFIGURABLE_ROLES, effectiveModules, parseAddonModules, parseModules, type ConfigurableRole, type Module } from "@/lib/modules";
import { isRole, type Role } from "@/lib/roles";

export type AppUser = {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
  /** Qué datos ve. Sin comercial asignado, todos. */
  scope: DataScope;
  /** Módulos que ve: los suyos si los tiene, si no los de su rol. */
  modules: Module[];
  /** Módulos propios. null: hereda los de su rol. */
  ownModules: Module[] | null;
  /** Módulos que se le han activado solo a él (hoy, el simulador). */
  addonModules: Module[];
};

/** Ámbito de datos de un usuario: con un comercial, solo ve la cartera de ese comercial de Odoo. */
export type DataScope = { comercial: number | null };

export function parseScope(value: unknown): DataScope {
  const comercial = (value as { comercial?: unknown } | null)?.comercial;
  return { comercial: typeof comercial === "number" && Number.isInteger(comercial) && comercial > 0 ? comercial : null };
}

type UserRow = {
  id: string;
  tenant_id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  password_hash: string;
  data_scope: unknown;
  own_modules: unknown;
  addon_modules: unknown;
  role_modules: unknown;
};

/** Columnas de un usuario, con los módulos de su rol. Se usa con «FROM users u ${ROLE_JOIN}». */
const USER_COLUMNS =
  "u.id, u.tenant_id, u.email, u.name, u.role, u.active, u.password_hash, u.data_scope, u.modules AS own_modules, u.addon_modules, rm.modules AS role_modules";
const ROLE_JOIN = "LEFT JOIN role_modules rm ON rm.tenant_id = u.tenant_id AND rm.role = u.role";

const MAX_FAILED_LOGINS = 10;
const LOCK_WINDOW_MINUTES = 15;

function toAppUser(row: UserRow): AppUser | null {
  if (!isRole(row.role)) return null;
  return {
    id: row.id,
    tenantId: row.tenant_id,
    email: row.email,
    name: row.name,
    role: row.role,
    scope: parseScope(row.data_scope),
    modules: effectiveModules(row.role, row.own_modules, row.role_modules, row.addon_modules, parseScope(row.data_scope).comercial),
    ownModules: parseModules(row.own_modules),
    addonModules: parseAddonModules(row.addon_modules),
  };
}

/**
 * Usuario activo de una sesión. `loginAt` es el momento de la entrada (ms): una sesión anterior
 * al último cambio de contraseña, de rol o de estado ya no vale.
 */
export async function findActiveUserById(id: string, loginAt: number): Promise<AppUser | null> {
  const rows = await query<UserRow>(
    `SELECT ${USER_COLUMNS}
       FROM users u ${ROLE_JOIN}
      WHERE u.id = $1 AND u.active
        AND (u.sessions_valid_from IS NULL OR u.sessions_valid_from <= to_timestamp($2::double precision / 1000))`,
    [id, loginAt],
  );
  return rows[0] ? toAppUser(rows[0]) : null;
}

export async function countUsers(): Promise<number> {
  const rows = await query<{ total: string }>("SELECT count(*) AS total FROM users");
  return Number(rows[0]?.total ?? 0);
}

/**
 * Comprueba email y contraseña. Devuelve null ante cualquier fallo, sin distinguir el motivo,
 * y bloquea temporalmente la cuenta tras demasiados intentos fallidos.
 */
export async function verifyCredentials(
  email: string,
  password: string,
  ip: string | null,
): Promise<(AppUser & { loginAt: number }) | null> {
  const rows = await query<UserRow>(
    `SELECT ${USER_COLUMNS}
       FROM users u ${ROLE_JOIN} WHERE lower(u.email) = lower($1)`,
    [email],
  );
  const row = rows[0];
  if (!row) {
    await verifyPassword(password, DUMMY_HASH);
    return null;
  }

  const failed = await query<{ total: string }>(
    `SELECT count(*) AS total FROM audit_log
      WHERE user_id = $1 AND action = 'login.fallido'
        AND created_at > now() - make_interval(mins => $2)`,
    [row.id, LOCK_WINDOW_MINUTES],
  );
  const locked = Number(failed[0]?.total ?? 0) >= MAX_FAILED_LOGINS;

  const passwordOk = await verifyPassword(password, row.password_hash);
  const user = toAppUser(row);
  if (!passwordOk || !row.active || locked || !user) {
    await audit({
      tenantId: row.tenant_id,
      userId: row.id,
      action: "login.fallido",
      entity: "user",
      entityId: row.id,
      detail: { motivo: locked ? "bloqueado" : !row.active ? "inactivo" : "credenciales" },
      ip,
    });
    return null;
  }

  // La hora de entrada sale del reloj de la base de datos, el mismo que marca cuándo dejan de
  // valer las sesiones: así no depende de que el servidor web y la base vayan en hora.
  const stamped = await query<{ login_at: string }>(
    "UPDATE users SET last_login_at = clock_timestamp() WHERE id = $1 RETURNING (extract(epoch FROM last_login_at) * 1000)::text AS login_at",
    [row.id],
  );
  const loginAt = Math.ceil(Number(stamped[0]?.login_at ?? Date.now()));
  await audit({
    tenantId: row.tenant_id,
    userId: row.id,
    action: "login.correcto",
    entity: "user",
    entityId: row.id,
    ip,
  });
  return { ...user, loginAt };
}

export class SetupClosedError extends Error {}

/** Alta inicial: crea el tenant y el primer administrador. Solo funciona con la tabla vacía. */
export async function createFirstAdmin(input: {
  tenantName: string;
  email: string;
  name: string;
  password: string;
  ip: string | null;
}): Promise<void> {
  const passwordHash = await hashPassword(input.password);
  await transaction(async (run) => {
    // Bloqueo para que dos altas simultáneas no creen dos administradores.
    await run("SELECT pg_advisory_xact_lock(727001)");
    const existing = await run<{ total: string }>("SELECT count(*) AS total FROM users");
    if (Number(existing[0]?.total ?? 0) > 0) throw new SetupClosedError();

    const tenants = await run<{ id: string }>(
      `INSERT INTO tenants (slug, name) VALUES ('principal', $1)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [input.tenantName],
    );
    const tenantId = tenants[0]!.id;
    const users = await run<{ id: string }>(
      `INSERT INTO users (tenant_id, email, name, password_hash, role)
       VALUES ($1, lower($2), $3, $4, 'sentidino_admin') RETURNING id`,
      [tenantId, input.email, input.name, passwordHash],
    );
    await audit(
      {
        tenantId,
        userId: users[0]!.id,
        action: "instalacion.primer_administrador",
        entity: "user",
        entityId: users[0]!.id,
        ip: input.ip,
      },
      run,
    );
  });
}

// --- Gestión de usuarios ---------------------------------------------------------------------

export type ManagedUser = AppUser & { active: boolean; lastLogin: string | null };

export async function listUsers(tenantId: string): Promise<ManagedUser[]> {
  const rows = await query<UserRow & { last_login_at: Date | null }>(
    `SELECT ${USER_COLUMNS}, u.last_login_at
       FROM users u ${ROLE_JOIN} WHERE u.tenant_id = $1 ORDER BY u.active DESC, u.name`,
    [tenantId],
  );
  return rows.flatMap((row) => {
    const user = toAppUser(row);
    return user ? [{ ...user, active: row.active, lastLogin: row.last_login_at?.toISOString() ?? null }] : [];
  });
}

export class EmailTakenError extends Error {}

export async function createUser(input: {
  tenantId: string;
  email: string;
  name: string;
  password: string;
  role: Role;
  scope: DataScope;
  modules?: Module[] | null;
  addons?: Module[];
}): Promise<string> {
  const passwordHash = await hashPassword(input.password);
  // El correo identifica al usuario al entrar: no puede repetirse en toda la instalación.
  const taken = await query("SELECT 1 FROM users WHERE lower(email) = lower($1)", [input.email]);
  if (taken.length) throw new EmailTakenError();
  const rows = await query<{ id: string }>(
    `INSERT INTO users (tenant_id, email, name, password_hash, role, data_scope, modules, addon_modules)
     VALUES ($1, lower($2), $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb) RETURNING id`,
    [
      input.tenantId,
      input.email,
      input.name,
      passwordHash,
      input.role,
      JSON.stringify(scopeJson(input.scope)),
      input.modules ? JSON.stringify(input.modules) : null,
      JSON.stringify(input.addons ?? []),
    ],
  );
  return rows[0]!.id;
}

const scopeJson = (scope: DataScope) => (scope.comercial ? { comercial: scope.comercial } : {});

/** Cambia rol, estado y ámbito de datos. Solo toca usuarios del mismo cliente. */
export async function updateUser(
  tenantId: string,
  userId: string,
  change: { role: Role; active: boolean; scope: DataScope; modules: Module[] | null; addons: Module[] },
): Promise<boolean> {
  const rows = await query<{ id: string }>(
    // Si cambia el rol, el estado o el ámbito, las sesiones abiertas de esa persona se cierran.
    `UPDATE users SET
        sessions_valid_from = CASE
          WHEN role <> $3 OR active <> $4 OR data_scope <> $5::jsonb THEN now() ELSE sessions_valid_from END,
        role = $3, active = $4, data_scope = $5::jsonb, modules = $6::jsonb, addon_modules = $7::jsonb, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 RETURNING id`,
    [
      tenantId,
      userId,
      change.role,
      change.active,
      JSON.stringify(scopeJson(change.scope)),
      change.modules ? JSON.stringify(change.modules) : null,
      JSON.stringify(change.addons),
    ],
  );
  return rows.length > 0;
}

export async function setPassword(tenantId: string, userId: string, password: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    "UPDATE users SET password_hash = $3, sessions_valid_from = now(), updated_at = now() WHERE tenant_id = $1 AND id = $2 RETURNING id",
    [tenantId, userId, await hashPassword(password)],
  );
  return rows.length > 0;
}

// --- Módulos por rol ---------------------------------------------------------------------------

/** Módulos configurados para cada rol del cliente. Los no configurados no aparecen. */
export async function roleModules(tenantId: string): Promise<Partial<Record<ConfigurableRole, Module[]>>> {
  const rows = await query<{ role: string; modules: unknown }>("SELECT role, modules FROM role_modules WHERE tenant_id = $1", [tenantId]);
  const result: Partial<Record<ConfigurableRole, Module[]>> = {};
  for (const row of rows) {
    const modules = parseModules(row.modules);
    if (modules && (CONFIGURABLE_ROLES as readonly string[]).includes(row.role)) result[row.role as ConfigurableRole] = modules;
  }
  return result;
}

export async function saveRoleModules(tenantId: string, role: ConfigurableRole, modules: Module[]): Promise<void> {
  await query(
    `INSERT INTO role_modules (tenant_id, role, modules) VALUES ($1, $2, $3::jsonb)
     ON CONFLICT (tenant_id, role) DO UPDATE SET modules = EXCLUDED.modules, updated_at = now()`,
    [tenantId, role, JSON.stringify(modules)],
  );
}
