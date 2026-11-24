"use server";

import { AuthError } from "next-auth";

import { signIn } from "@/auth";
import { consume, LIMITS } from "@/lib/rate-limit";
import { clientIp, safeInternalPath } from "@/lib/request";

/** Tras un error se devuelve el email escrito (nunca la contraseña). */
export type LoginState = { error: string | null; email: string };

export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const redirectTo = safeInternalPath(formData.get("callbackUrl"));

  if (!email || !password) {
    return { error: "Escribe tu email y tu contraseña.", email };
  }

  // Frena la fuerza bruta y el relleno de credenciales, exista o no la cuenta.
  const [byIp, byEmail] = await Promise.all([consume(LIMITS.loginIp, await clientIp()), consume(LIMITS.loginEmail, email)]);
  if (!byIp.ok || !byEmail.ok) {
    return { error: "Demasiados intentos seguidos. Espera unos minutos y vuelve a probar.", email };
  }

  try {
    await signIn("credentials", { email, password, redirectTo });
  } catch (error) {
    if (error instanceof AuthError) {
      // Mismo mensaje para cualquier fallo: no se revela si el email existe.
      return { error: "Email o contraseña incorrectos.", email };
    }
    throw error; // La redirección tras entrar llega como excepción y debe propagarse.
  }
  return { error: null, email };
}
