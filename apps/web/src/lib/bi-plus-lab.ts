/**
 * Laboratorio de diseño de Sentidiño BI+: prototipos con datos de ejemplo. Nunca en producción, y
 * fuera de ella solo si se activa a propósito con BI_PLUS_LAB=1 (vistas previas y desarrollo).
 */
export function labEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.BI_PLUS_LAB === "1" && env.VERCEL_ENV !== "production";
}
