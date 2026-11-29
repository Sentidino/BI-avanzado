import { Info, OctagonAlert, TriangleAlert } from "lucide-react";

import { SEVERITY_LABEL, type Severity } from "@/lib/project-view";
import { cn } from "@/lib/utils";

const STYLE: Record<Severity, { icon: typeof Info; className: string }> = {
  critica: { icon: OctagonAlert, className: "border-destructive/40 bg-destructive/10 text-destructive" },
  aviso: { icon: TriangleAlert, className: "border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300" },
  info: { icon: Info, className: "border-border bg-muted text-muted-foreground" },
};

/** Semáforo de un proyecto: icono y palabra, nunca solo color. Sin alertas, «En orden». */
export function SeverityBadge({ severity, className }: { severity: Severity | null; className?: string }) {
  if (severity === null) return <span className={cn("inline-flex rounded-full border border-border px-2 py-0.5 text-[11px] font-semibold text-muted-foreground", className)}>En orden</span>;
  const { icon: Icon, className: tone } = STYLE[severity];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold", tone, className)}>
      <Icon aria-hidden className="size-3" />
      {SEVERITY_LABEL[severity]}
    </span>
  );
}
