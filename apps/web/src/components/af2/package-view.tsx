import Link from "next/link";

import { PackageLineChart } from "@/components/af2/package-chart";
import { ChartCard } from "@/components/cashflow/chart-card";
import { formatFact, formatValue, NATURE_LABELS, STATUS_LABELS } from "@/lib/af2-format";
import { affectedLabels, chartRows, chartSeries, keyFacts, type Af2Chart, type Af2Package } from "@/lib/af2-package";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Códigos de salida parcial que se resuelven registrando un dato en Ajustes → Liquidez. */
const FIXABLE_IN_LIQUIDITY = new Set(["sin_reserva_operativa", "sin_lineas_de_credito"]);

const CONCILIATION_LABELS: Record<Af2Package["conciliacion"], string> = {
  no_medida: "saldo contable, sin conciliar con el banco",
  parcial: "conciliación bancaria parcial",
  conciliada: "conciliado con el banco",
};

/** Estado del análisis. «Parcial» y «Sin datos» se dicen con palabras, no solo con color. */
export function StatusBadge({ status }: { status: Af2Package["estado"] }) {
  return (
    <span className={cn("inline-flex h-6 items-center rounded-md border px-2 text-xs font-medium", status === "ok" ? "text-muted-foreground" : "border-foreground/30 bg-secondary text-foreground")}>
      {STATUS_LABELS[status]}
    </span>
  );
}

/** De dónde sale el análisis: empresa, corte, datos y la ejecución que lo respalda. */
export function PackageMeta({ pkg, className }: { pkg: Af2Package; className?: string }) {
  return (
    <p className={cn("text-[13px] text-muted-foreground", className)}>
      {pkg.perimetro.empresa} · Corte del {formatDate(pkg.corte)} · Datos de Odoo del {formatDateTime(pkg.sincronizado)} · Calculado el {formatDateTime(pkg.creado)} · {CONCILIATION_LABELS[pkg.conciliacion]}
    </p>
  );
}

/** Los hechos que resumen el análisis. Lo que falta se rotula «Pendiente», nunca cero. */
export function KeyFacts({ pkg, compact }: { pkg: Af2Package; compact?: boolean }) {
  const facts = keyFacts(pkg);
  if (facts.length === 0) return null;
  return (
    <dl aria-label="Resumen del análisis" className={cn("grid gap-3", compact ? "sm:grid-cols-2 xl:grid-cols-4" : "sm:grid-cols-2 lg:grid-cols-4")}>
      {facts.map(({ fact, detail }) => (
        <div key={fact.id} className={cn("rounded-xl border bg-card", compact ? "p-3" : "p-4")}>
          <dt className="text-[13px] text-muted-foreground">{fact.etiqueta}</dt>
          <dd className={cn("tabular mt-1", fact.valor === null ? "text-base font-medium text-muted-foreground" : cn("font-semibold tracking-[-0.01em]", compact ? "text-lg" : "text-2xl"))}>{formatFact(fact)}</dd>
          <dd className="mt-1 text-[13px] text-muted-foreground">
            {NATURE_LABELS[fact.naturaleza]}
            {detail && detail.valor !== null ? ` · ${formatFact(detail)}` : ""}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Una gráfica del paquete con la misma información en tabla. */
export function PackageChartCard({
  pkg,
  chart,
  description,
  selected,
  onSelect,
}: {
  pkg: Af2Package;
  chart: Af2Chart;
  description?: React.ReactNode;
  selected?: number;
  onSelect?: (index: number) => void;
}) {
  const series = chartSeries(pkg, chart);
  const rows = chartRows(pkg, chart);
  return (
    <ChartCard
      title={chart.titulo}
      description={description}
      table={{ columns: rows.columns, rows: rows.rows.map((row) => [`${row.etiqueta} · hasta el ${formatDate(row.x)}`, ...row.valores.map((value, index) => formatValue(value, series[index]?.unidad ?? "moneda"))]) }}
    >
      <PackageLineChart chart={chart} series={series} selected={selected} onSelect={onSelect} />
    </ChartCard>
  );
}

/** Salidas parciales: qué falta, a qué afecta y, si se arregla registrando un dato, dónde. */
export function PackageLimits({ pkg, canFix, headingId }: { pkg: Af2Package; canFix: boolean; headingId: string }) {
  if (pkg.limitaciones.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="rounded-xl border bg-card p-5">
      <h2 id={headingId} className="text-base font-semibold tracking-tight">
        Qué falta para completar el análisis
      </h2>
      <ul className="mt-3 grid gap-3 text-sm">
        {pkg.limitaciones.map((limit) => {
          const affected = affectedLabels(pkg, limit.afecta);
          return (
            <li key={`${limit.codigo}-${limit.detalle ?? ""}`} className="grid gap-0.5">
              <span>
                {limit.mensaje}
                {limit.detalle ? ` (${limit.detalle})` : ""}
              </span>
              {affected.length ? <span className="text-[13px] text-muted-foreground">Afecta a: {affected.join("; ")}.</span> : null}
              {FIXABLE_IN_LIQUIDITY.has(limit.codigo) ? (
                canFix ? (
                  <Link href="/ajustes/liquidez" className="w-fit text-[13px] font-medium underline underline-offset-4">
                    Registrarlo en Ajustes → Liquidez
                  </Link>
                ) : (
                  <span className="text-[13px] text-muted-foreground">Lo registra la administración en Ajustes → Liquidez.</span>
                )
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Todos los hechos del paquete, con su naturaleza: dato real, previsión o dato registrado a mano. */
export function FactTable({ pkg, headingId }: { pkg: Af2Package; headingId: string }) {
  return (
    <section aria-labelledby={headingId} className="rounded-xl border bg-card">
      <h2 id={headingId} className="px-5 pt-5 text-base font-semibold tracking-tight">
        Todas las cifras del análisis
      </h2>
      <div className="relative mt-3 overflow-x-auto">
        <table className="tabular w-full min-w-max text-sm">
          <thead>
            <tr className="border-y text-left text-muted-foreground">
              <th scope="col" className="px-5 py-2 font-medium">
                Cifra
              </th>
              <th scope="col" className="px-5 py-2 text-right font-medium">
                Valor
              </th>
              <th scope="col" className="px-5 py-2 font-medium">
                Qué es
              </th>
              <th scope="col" className="px-5 py-2 font-medium">
                Fecha
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {pkg.hechos.map((fact) => (
              <tr key={fact.id}>
                <th scope="row" className="px-5 py-2 text-left font-normal">
                  {fact.etiqueta}
                </th>
                <td className={cn("px-5 py-2 text-right", fact.valor === null && "text-muted-foreground")}>{formatFact(fact)}</td>
                <td className="px-5 py-2 text-muted-foreground">{NATURE_LABELS[fact.naturaleza]}</td>
                <td className="px-5 py-2 text-muted-foreground">{fact.fecha ? formatDate(fact.fecha) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
