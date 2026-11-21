import { CircleCheck, Lightbulb, OctagonAlert, TriangleAlert } from "lucide-react";

import type { CashflowDecision } from "@/lib/cashflow";
import { formatValue } from "@/lib/format";
import { cn } from "@/lib/utils";

export const SEVERITY = {
  critica: { label: "Urgente", Icon: OctagonAlert, tone: "text-status-critical", bar: "bg-status-critical" },
  aviso: { label: "Atención", Icon: TriangleAlert, tone: "text-status-warning", bar: "bg-status-warning" },
  oportunidad: { label: "Oportunidad", Icon: Lightbulb, tone: "text-primary", bar: "bg-primary" },
  positiva: { label: "Va bien", Icon: CircleCheck, tone: "text-status-good", bar: "bg-status-good" },
} as const;

export function SeverityTag({ severity }: { severity: CashflowDecision["severidad"] }) {
  const { label, Icon, tone } = SEVERITY[severity];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-foreground uppercase">
      <Icon aria-hidden className={cn("size-4", tone)} />
      {label}
    </span>
  );
}

/** Recomendaciones. Cada una enseña las cifras que la disparan: nada sale de una caja negra. */
export function DecisionList({ decisions }: { decisions: CashflowDecision[] }) {
  if (decisions.length === 0) {
    return (
      <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
        Con los datos de este periodo no salta ninguna regla. No hay nada urgente que decidir sobre la
        caja.
      </p>
    );
  }
  return (
    <ol className="grid gap-3 lg:grid-cols-2">
      {decisions.map((decision) => (
        <li
          key={decision.id}
          className="relative overflow-hidden rounded-xl border bg-card p-5 pl-6 sm:p-6 sm:pl-7"
        >
          <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", SEVERITY[decision.severidad].bar)} />
          <SeverityTag severity={decision.severidad} />
          <h4 className="mt-2 text-[17px] leading-snug font-semibold tracking-tight">{decision.titulo}</h4>
          <p className="mt-1.5 text-sm text-muted-foreground">{decision.detalle}</p>
          <p className="mt-3 text-sm font-medium">{decision.accion}</p>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-4">
            {decision.cifras.map((figure) => (
              <div key={figure.etiqueta} className="min-w-0">
                <dt className="truncate text-xs text-muted-foreground" title={figure.etiqueta}>
                  {figure.etiqueta}
                </dt>
                <dd className="tabular mt-0.5 text-sm font-semibold">
                  {formatValue(figure.valor, figure.unidad)}
                </dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ol>
  );
}
