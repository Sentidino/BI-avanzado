import "server-only";

import { headers } from "next/headers";

/** IP del cliente tal como la informa la plataforma (Vercel rellena x-forwarded-for). */
export async function clientIp(): Promise<string | null> {
  const forwarded = (await headers()).get("x-forwarded-for");
  const ip = forwarded?.split(",")[0]?.trim();
  return ip && ip.length <= 45 ? ip : null;
}

/** Solo se aceptan destinos internos, para que el login no sirva de redirección abierta. */
export function safeInternalPath(value: unknown, fallback = "/"): string {
  if (typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  return value;
}
