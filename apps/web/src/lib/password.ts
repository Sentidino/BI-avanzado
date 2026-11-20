import bcrypt from "bcryptjs";

const COST = 12;
export const MIN_PASSWORD_LENGTH = 12;
/** bcrypt solo usa los primeros 72 bytes: se rechaza lo que pase de ahí en vez de truncarlo. */
export const MAX_PASSWORD_BYTES = 72;

export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`;
  }
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) {
    return "La contraseña es demasiado larga.";
  }
  return null;
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

/** Hash de relleno para gastar el mismo tiempo cuando el usuario no existe. */
export const DUMMY_HASH = "$2b$12$B9n6Bpc8CG/Q4nya1Plx0e8.W89/IICoozhUi8Ndca3yOFE85ydh6";
