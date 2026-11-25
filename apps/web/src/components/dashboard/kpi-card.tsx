import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import Link from "next/link";

import { Sparkline } from "@/components/dashboard/sparkline";
import type { Kpi } from "@/lib/dashboard";
import { formatDecimal, formatPercent, formatValue } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Variación frente a la comparación. El color dice si mejora o empeora, no si sube o baja. */
export function KpiDelta({ kpi }: { kpi: Kpi }) {
  if (kpi.fotoActual) return <span className="text-xs text-muted-foreground">Foto de la última sincronización</span>;
  if (kpi.variacion === null || kpi.anterior === null) {
    return <span className="text-xs text-muted-foreground">Sin dato con el que comparar</span>;
  }
  const change = Number(kpi.variacion);
  const good = kpi.sentido === "neutro" || change === 0 ? null : change > 0 === (kpi.sentido === "sube_bueno");
  const Icon = change > 0 ? ArrowUpRight : change < 0 ? ArrowDownRight : ArrowRight;
  const sign = change > 0 ? "+" : change < 0 ? "−" : "";
  const amount =
    kpi.unidad === "porcentaje"
      ? `${formatDecimal(Math.abs(change))} pt`
      : formatValue(String(Math.abs(change)), kpi.unidad);
  return (
    <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 font-semibold",
          good === true && "text-success",
          good === false && "text-destructive",
          good === null && "text-foreground",
        )}
      >
        <Icon aria-hidden className="size-3.5 self-center" />
        <span className="sr-only">{good === true ? "Mejora: " : good === false ? "Empeora: " : ""}</span>
        {sign}
        {amount}
        {kpi.variacionPct !== null && kpi.unidad !== "porcentaje"
          ? ` (${sign}${formatPercent(Math.abs(Number(kpi.variacionPct)))})`
          : ""}
      </span>
      <span>antes {formatValue(kpi.anterior, kpi.unidad)}</span>
    </span>
  );
}

/** Tarjeta KPI: valor grande, variación, minigráfica de doce meses y enlace al detalle. */
export function KpiCard({ kpi, href, hero }: { kpi: Kpi; href?: string; hero?: boolean }) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">{kpi.nombre}</h2>
        {href ? (
          <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" />
        ) : null}
      </div>
      <p
        className={cn(
          "mt-2 font-semibold tracking-tight",
          hero ? "text-[clamp(2rem,4.5vw,2.75rem)] leading-none tracking-[-0.03em]" : "text-2xl",
        )}
      >
        {formatValue(kpi.valor, kpi.unidad)}
      </p>
      <div className="mt-2 min-h-8">
        <KpiDelta kpi={kpi} />
      </div>
      {kpi.serie.length > 1 ? (
        <Sparkline values={kpi.serie.map((p) => p.valor)} className={cn("w-full", hero ? "mt-6 min-h-28 flex-1" : "mt-3 h-9")} />
      ) : (
        <div className="mt-3 h-9" />
      )}
    </>
  );
  const frame = cn("flex flex-col rounded-xl border bg-card p-5 shadow-xs", hero && "h-full");
  return href ? (
    <Link
      href={href}
      title={`${kpi.nombre}: ${kpi.formula}`}
      className={cn(frame, "group press press-soft outline-none hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50")}
    >
      {body}
    </Link>
  ) : (
    <div className={frame} title={`${kpi.nombre}: ${kpi.formula}`}>
      {body}
    </div>
  );
}
