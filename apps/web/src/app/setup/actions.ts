"use server";

import { timingSafeEqual } from "node:crypto";

import { redirect } from "next/navigation";
import { z } from "zod";

import { passwordProblem } from "@/lib/password";
import { consume, LIMITS } from "@/lib/rate-limit";
import { clientIp } from "@/lib/request";
import { createFirstAdmin, SetupClosedError } from "@/lib/users";

export type SetupValues = { tenantName: string; name: string; email: string };
/** Tras un error se devuelven los valores escritos (nunca la contraseña ni el código). */
export type SetupState = { error: string | null; values: SetupValues };

const schema = z.object({
  token: z.string().min(1),
  tenantName: z.string().trim().min(2).max(200),
  name: z.string().trim().min(2).max(200),
  email: z.email().max(320),
  password: z.string(),
});

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function setup(_previous: SetupState, formData: FormData): Promise<SetupState> {
  const values: SetupValues = {
    tenantName: String(formData.get("tenantName") ?? ""),
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
  };
  const fail = (error: string): SetupState => ({ error, values });

  const expected = process.env.SETUP_TOKEN;
  if (!expected) return fail("La instalación inicial no está habilitada.");

  if (!(await consume(LIMITS.setupIp, await clientIp())).ok) {
    return fail("Demasiados intentos. Espera una hora y vuelve a probar.");
  }

  const parsed = schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return fail("Revisa los datos: falta algún campo o el email no es válido.");
  const { token, tenantName, name, email, password } = parsed.data;

  if (!tokenMatches(token, expected)) return fail("El código de instalación no es correcto.");
  const problem = passwordProblem(password);
  if (problem) return fail(problem);

  try {
    await createFirstAdmin({ tenantName, name, email, password, ip: await clientIp() });
  } catch (error) {
    if (error instanceof SetupClosedError) {
      return fail("La instalación ya se completó. Entra con tu cuenta.");
    }
    throw error;
  }
  redirect("/login");
}
