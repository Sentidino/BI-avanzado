import "server-only";

import { unstable_rethrow } from "next/navigation";
import { z } from "zod";

const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Dirección del motor. En las vistas previas de Vercel, ENGINE_URL puede llevar el marcador
 * {branch} para apuntar al despliegue del motor de la misma rama:
 *   https://mi-motor-git-{branch}-mi-equipo.vercel.app
 */
export function resolveEngineUrl(
  raw: string | undefined,
  branch: string | undefined,
): string {
  if (!raw) throw new EngineError("config", "Falta la variable de entorno ENGINE_URL.");
  let url = raw.trim();
  if (url.includes("{branch}")) {
    if (!branch) {
      throw new EngineError("config", "ENGINE_URL usa {branch} pero no se conoce la rama.");
    }
    // Misma normalización que aplica Vercel al nombre de la rama en sus URLs.
    const slug = branch
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    url = url.replaceAll("{branch}", slug);
  }
  if (!/^https?:\/\//.test(url)) url = `https://${url}`;
  return url.replace(/\/+$/, "");
}

export type EngineErrorKind = "config" | "unreachable" | "unauthorized" | "invalid" | "rejected" | "restricted";

export class EngineError extends Error {
  constructor(
    readonly kind: EngineErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "EngineError";
  }
}

type EngineRequest = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  /** Tenant de la sesión. El motor lo exige en las rutas de datos. */
  tenantId?: string;
  timeoutMs?: number;
};

/** Llamada autenticada al motor. Solo se ejecuta en el servidor: el secreto nunca sale de aquí. */
/** Ruta para los registros: sin la cadena de consulta, que puede llevar un NIF, un nombre o un correo. */
export const loggable = (path: string): string => path.split("?")[0] ?? path;

export async function engineFetch(path: string, request: EngineRequest = {}): Promise<unknown> {
  const secret = process.env.ENGINE_SHARED_SECRET;
  if (!secret) {
    throw new EngineError("config", "Falta la variable de entorno ENGINE_SHARED_SECRET.");
  }
  const base = resolveEngineUrl(process.env.ENGINE_URL, process.env.VERCEL_GIT_COMMIT_REF);

  const headers: Record<string, string> = { "X-Engine-Secret": secret, Accept: "application/json" };
  if (request.tenantId) headers["X-Tenant-Id"] = request.tenantId;
  if (request.body !== undefined) headers["Content-Type"] = "application/json";

  const method = request.method ?? "GET";
  const send = () =>
    fetch(`${base}${path}`, {
      method,
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      cache: "no-store",
      signal: AbortSignal.timeout(request.timeoutMs ?? REQUEST_TIMEOUT_MS),
    });
  const started = Date.now();
  let response: Response;
  try {
    try {
      response = await send();
    } catch (error) {
      unstable_rethrow(error);
      // Una lectura que pierde la conexión antes de tener respuesta se repite una vez. Un tiempo
      // agotado no: el motor podría seguir trabajando y repetir solo duplicaría la carga.
      if (method !== "GET" || isTimeout(error)) throw error;
      console.warn(`Motor: ${method} ${loggable(path)} sin respuesta (${failureCause(error)}); se repite una vez.`);
      response = await send();
    }
  } catch (error) {
    // Next cancela las peticiones de un prerenderizado que ya ha terminado. Ese rechazo es suyo y
    // React lo descarta; convertirlo en «El motor no responde» lo pintaba como un fallo real.
    unstable_rethrow(error);
    // Sin cuerpo ni cabeceras: solo la ruta, la causa y cuánto tardó, para poder diagnosticarlo.
    console.error(`Motor: ${method} ${loggable(path)} sin respuesta tras ${Date.now() - started} ms (${failureCause(error)}).`);
    throw new EngineError("unreachable", "El motor no responde.");
  }
  if (response.status === 401) {
    throw new EngineError("unauthorized", "El motor ha rechazado el secreto compartido.");
  }
  if ([400, 403, 404, 409, 422].includes(response.status)) {
    // Petición rechazada por el motor (dato imposible, sin permiso sobre ese dato, inexistente, conflicto o no
    // válida): su explicación está escrita para el usuario y sirve para corregirla.
    const detail = await response
      .json()
      .then((body: { detail?: unknown }) => (typeof body.detail === "string" ? body.detail : null))
      .catch(() => null);
    throw new EngineError("rejected", detail ?? "El motor ha rechazado la petición.");
  }
  if (!response.ok) {
    throw new EngineError("unreachable", `El motor ha respondido con un error ${response.status}.`);
  }
  try {
    return await response.json();
  } catch {
    throw new EngineError("invalid", "El motor ha devuelto una respuesta que no es JSON.");
  }
}

const engineStatusSchema = z.object({
  version: z.string(),
  time: z.iso.datetime({ offset: true }),
  database: z.object({
    connected: z.boolean(),
    latency_ms: z.number().nullable(),
    server_version: z.string().nullable(),
    migration: z.string().nullable(),
    error: z.string().nullable(),
  }),
  catalog_metrics: z.number().nullable().optional(),
});

export type EngineStatus = z.infer<typeof engineStatusSchema>;

export async function getEngineStatus(): Promise<EngineStatus> {
  const parsed = engineStatusSchema.safeParse(await engineFetch("/status"));
  if (!parsed.success) {
    throw new EngineError("invalid", "El motor ha devuelto un estado con formato inesperado.");
  }
  return parsed.data;
}

/** Resultado de una carga del motor sin excepciones: la página decide qué enseñar si falla. */
export async function attempt<T>(work: Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    return { ok: true, data: await work };
  } catch (error) {
    if (error instanceof EngineError) return { ok: false, error: error.message };
    throw error;
  }
}

function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** Causa técnica de un fallo de red («ECONNRESET», «TimeoutError»…), sin datos de la petición. */
export function failureCause(error: unknown): string {
  if (isTimeout(error)) return (error as DOMException).name;
  const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  if (cause && typeof cause.code === "string") return cause.code;
  return error instanceof Error ? `${error.name}: ${error.message.slice(0, 120)}` : "desconocida";
}
