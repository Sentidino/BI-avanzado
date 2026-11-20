import NextAuth from "next-auth";

import { authConfig } from "@/auth.config";

/**
 * Primera barrera: sin sesión, cualquier ruta que no sea pública redirige a /login.
 * La comprobación definitiva (usuario activo y rol) se hace en el servidor, en lib/session.ts.
 */
export default NextAuth(authConfig).auth;

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico).*)"],
};
