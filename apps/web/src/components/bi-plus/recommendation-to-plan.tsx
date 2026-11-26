"use client";

import { ClipboardPlus } from "lucide-react";
import { useActionState } from "react";

import { recommendationToActionAction, type BiPlusActionState } from "@/app/(app)/bi-plus/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Botón «Llevar al plan de mejora» de una recomendación vigente. */
export function RecommendationToPlan({ id, empresa }: { id: string; empresa: number }) {
  const [state, action, pending] = useActionState<BiPlusActionState, FormData>(recommendationToActionAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="empresa" value={empresa} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <ClipboardPlus aria-hidden className="size-3.5" />
        {pending ? "Añadiendo…" : "Llevar al plan de mejora"}
      </Button>
      <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
        {state?.message ?? ""}
      </span>
    </form>
  );
}
