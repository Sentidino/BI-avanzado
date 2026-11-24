import type { Instrumentation } from "next";

/** Errores del servidor (páginas, rutas, acciones y proxy) al registro de errores de la app. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { placeOf, recordError } = await import("@/lib/errors");
  const kind = error instanceof Error ? error.name : typeof error;
  const digest = typeof error === "object" && error !== null && "digest" in error ? String(error.digest) : null;
  await recordError({ kind: `${context.routeType}:${kind}`, place: placeOf(request.method, request.path), digest });
};
