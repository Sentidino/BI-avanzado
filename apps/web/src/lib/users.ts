import "server-only";

import { audit } from "@/lib/audit";
import { query, transaction } from "@/lib/db";
import { DUMMY_HASH, hashPassword, verifyPassword } from "@/lib/password";
import { isRole, type Role } from "@/lib/roles";

export type AppUser = {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: Role;
};

type UserRow = {
  id: string;
  tenant_id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  password_hash: string;
};

const MAX_FAILED_LOGINS = 10;
const LOCK_WINDOW_MINUTES = 15;

function toAppUser(row: UserRow): AppUser | null {
  if (!isRole(row.role)) return null;
  return { id: row.id, tenantId: row.tenant_id, email: row.email, name: row.name, role: row.role };
}

export async function findActiveUserById(id: string): Promise<AppUser | null> {
  const rows = await query<UserRow>(
    `SELECT id, tenant_id, email, name, role, active, password_hash
       FROM users WHERE id = $1 AND active`,
    [id],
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
): Promise<AppUser | null> {
  const rows = await query<UserRow>(
    `SELECT id, tenant_id, email, name, role, active, password_hash
       FROM users WHERE lower(email) = lower($1)`,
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

  await query("UPDATE users SET last_login_at = now() WHERE id = $1", [row.id]);
  await audit({
    tenantId: row.tenant_id,
    userId: row.id,
    action: "login.correcto",
    entity: "user",
    entityId: row.id,
    ip,
  });
  return user;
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
