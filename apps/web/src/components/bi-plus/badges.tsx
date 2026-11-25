import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, CircleMinus, CircleX, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";

import {
  CONTROL_STATE_LABELS,
  DATA_NEED_LABELS,
  NATURE_LABELS,
  SEVERITY_LABELS,
  type ControlState,
  type DataNeed,
  type Nature,
  type Severity,
} from "@/lib/bi-plus-labels";
import { cn } from "@/lib/utils";

/**
 * Etiquetas de estado de Sentidiño BI+. Icono y texto siempre juntos: el color solo refuerza.
 * Los colores de estado son los de la app (--status-*), reservados para eso.
 */
function Tag({ icon: Icon, label, tone }: { icon: LucideIcon; label: string; tone: "critical" | "warning" | "good" | "neutral" | "info" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        tone === "critical" && "border-status-critical/40 bg-status-critical/10 text-foreground",
        tone === "warning" && "border-status-warning/50 bg-status-warning/10 text-foreground",
        tone === "good" && "border-status-good/40 bg-status-good/10 text-foreground",
        tone === "info" && "border-primary/30 bg-primary/5 text-foreground",
        tone === "neutral" && "border-border bg-muted/60 text-muted-foreground",
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          "size-3.5 shrink-0",
          tone === "critical" && "text-status-critical",
          tone === "warning" && "text-status-warning",
          tone === "good" && "text-status-good",
          tone === "info" && "text-primary",
        )}
      />
      {label}
    </span>
  );
}

const STATE_STYLE: Record<ControlState, { icon: LucideIcon; tone: "critical" | "warning" | "good" | "neutral" | "info" }> = {
  conforme: { icon: CircleCheck, tone: "good" },
  incidencia: { icon: CircleX, tone: "critical" },
  revision: { icon: CircleHelp, tone: "warning" },
  no_probado: { icon: CircleDashed, tone: "neutral" },
  no_aplica: { icon: CircleMinus, tone: "neutral" },
  no_disponible: { icon: CircleDashed, tone: "neutral" },
};

export function ControlStateBadge({ state }: { state: ControlState }) {
  const style = STATE_STYLE[state];
  return <Tag icon={style.icon} tone={style.tone} label={CONTROL_STATE_LABELS[state]} />;
}

const SEVERITY_STYLE: Record<Severity, { icon: LucideIcon; tone: "critical" | "warning" | "neutral" | "info" }> = {
  critica: { icon: OctagonAlert, tone: "critical" },
  alta: { icon: TriangleAlert, tone: "critical" },
  media: { icon: CircleAlert, tone: "warning" },
  leve: { icon: Info, tone: "neutral" },
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  const style = SEVERITY_STYLE[severity];
  return <Tag icon={style.icon} tone={style.tone} label={SEVERITY_LABELS[severity]} />;
}

export function NatureBadge({ nature }: { nature: Nature }) {
  const style = { error_confirmado: CircleX, anomalia: CircleHelp, mejora: Info, tecnica: CircleDashed }[nature];
  return <Tag icon={style} tone={nature === "error_confirmado" ? "critical" : nature === "anomalia" ? "warning" : "info"} label={NATURE_LABELS[nature]} />;
}

export function DataNeedBadge({ need }: { need: DataNeed }) {
  const icon = { disponibles: CircleCheck, parciales: CircleHelp, sincronizar: CircleDashed, externos: CircleMinus }[need];
  return <Tag icon={icon} tone={need === "disponibles" ? "info" : "neutral"} label={DATA_NEED_LABELS[need]} />;
}
