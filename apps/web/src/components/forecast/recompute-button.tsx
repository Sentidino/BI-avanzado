"use client";

import { RefreshCw } from "lucide-react";
import { useActionState } from "react";

import { recompute, type RecomputeState } from "@/app/(app)/previsiones/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function RecomputeButton({ label = "Recalcular" }: { label?: string }) {
  const [state, action, pending] = useActionState<RecomputeState>(recompute, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        <RefreshCw aria-hidden className={cn("size-3.5", pending && "animate-spin motion-reduce:animate-none")} />
        {pending ? "Calculando…" : label}
      </Button>
      <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
        {state?.message ?? ""}
      </span>
    </form>
  );
}
