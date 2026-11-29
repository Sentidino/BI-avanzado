import { Repeat } from "lucide-react";

import { cn } from "@/lib/utils";

/** Marca de «suscripción»: icono y palabra, nunca solo color. */
export function SubscriptionBadge({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary", className)}>
      <Repeat aria-hidden className="size-3" />
      {children}
    </span>
  );
}
