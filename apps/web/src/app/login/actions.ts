"use server";

import { AuthError } from "next-auth";

import { signIn } from "@/auth";
import { safeInternalPath } from "@/lib/request";

/** Tras un error se devuelve el email escrito (nunca la contraseña). */
export type LoginState = { error: string | null; email: string };

export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const redirectTo = safeInternalPath(formData.get("callbackUrl"));

  if (!email || !password) {
    return { error: "Escribe tu email y tu contraseña.", email };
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
