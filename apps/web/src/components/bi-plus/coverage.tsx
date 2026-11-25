import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

export type CoverageCounts = {
  /** Controles del catálogo. */
  total: number;
  /** Ejecutados en el corte elegido. */
  ejecutados: number;
  conformes: number;
  incidencias: number;
  revision: number;
  /** Sin resultado: no implementados, no probados por falta de datos o no aplicables. */
  sin_resultado: number;
};

/**
 * Cobertura de una revisión. Lo primero que se ve: cuántos controles se han ejecutado de verdad.
 * Un control no ejecutado nunca suma a «conformes».
 */
export function CoverageTiles({ counts, label }: { counts: CoverageCounts; label: string }) {
  const tiles: { id: keyof CoverageCounts; title: string; help: string; strong?: boolean }[] = [
    { id: "ejecutados", title: "Controles ejecutados", help: `de ${formatInteger(counts.total)} en el catálogo`, strong: true },
    { id: "conformes", title: "Conformes", help: "sin excepciones con la cobertura exigida" },
    { id: "incidencias", title: "Con incidencia", help: "al menos una excepción" },
    { id: "revision", title: "En revisión", help: "regla de juicio: decide una persona" },
    { id: "sin_resultado", title: "Sin resultado", help: "no implementados, sin datos o no aplicables" },
  ];
  return (
    <section aria-label={label} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      {tiles.map((tile) => (
        <div key={tile.id} className={cn("rounded-xl border bg-card p-4", tile.strong && "sm:col-span-2 lg:col-span-1")}>
          <p className="text-[13px] font-medium text-muted-foreground">{tile.title}</p>
          <p className="mt-1 text-3xl font-semibold tracking-[-0.02em] tabular-nums">{formatInteger(counts[tile.id])}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">{tile.help}</p>
        </div>
      ))}
    </section>
  );
}
