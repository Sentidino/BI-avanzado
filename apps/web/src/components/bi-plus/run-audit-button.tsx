"use client";

import { Play } from "lucide-react";
import { useActionState } from "react";

import { runAuditAction, type BiPlusActionState } from "@/app/(app)/bi-plus/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function RunAuditButton({ disabled, reason }: { disabled?: boolean; reason?: string }) {
  const [state, action, pending] = useActionState<BiPlusActionState>(runAuditAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <Button type="submit" size="sm" disabled={pending || disabled}>
        <Play aria-hidden className="size-3.5" />
        {pending ? "Revisando…" : "Ejecutar revisión"}
      </Button>
      <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
        {state?.message ?? (disabled ? reason : "")}
      </span>
    </form>
  );
}
