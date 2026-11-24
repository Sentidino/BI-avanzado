import type { NextAuthConfig } from "next-auth";

import { isRole } from "@/lib/roles";

/** Rutas accesibles sin sesión. Todo lo demás exige haber entrado. */
// /api/cron no usa sesión: se protege con CRON_SECRET en la propia ruta.
// /privacidad la tiene que poder leer cualquiera antes de entrar.
const PUBLIC_PATHS = ["/login", "/setup", "/privacidad", "/api/cron"];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/**
 * Configuración sin acceso a base de datos, compartida por el proxy y por el servidor.
 * El proveedor de credenciales se añade en auth.ts.
 */
export const authConfig = {
  trustHost: true,
  pages: { signIn: "/login" },
  session: { strategy: "jwt", maxAge: 60 * 60 * 12 },
  providers: [],
  logger: {
    error(error) {
      // Una contraseña mala no es un error del sistema: ya queda en audit_log.
      if (error.name === "CredentialsSignin") return;
      console.error(`[auth] ${error.name}: ${error.message}`);
    },
  },
  callbacks: {
    authorized({ auth, request }) {
      const { pathname, search } = request.nextUrl;
      if (isPublicPath(pathname) || auth?.user) return true;
      // Las rutas de API responden 401; las páginas llevan al login recordando el origen.
      if (pathname.startsWith("/api/")) {
        return Response.json({ error: "No autenticado." }, { status: 401 });
      }
      const login = new URL("/login", request.nextUrl);
      if (pathname !== "/") login.searchParams.set("callbackUrl", `${pathname}${search}`);
      return Response.redirect(login);
    },
    jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
        token.role = user.role;
        token.tenantId = user.tenantId;
        // Momento de la entrada: permite cerrar las sesiones anteriores a un cambio de contraseña.
        token.loginAt = user.loginAt;
      }
      return token;
    },
    session({ session, token }) {
      if (token.sub && isRole(token.role) && typeof token.tenantId === "string") {
        session.user.id = token.sub;
        session.user.role = token.role;
        session.user.tenantId = token.tenantId;
        session.user.loginAt = typeof token.loginAt === "number" ? token.loginAt : 0;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
