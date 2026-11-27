"use client";

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { narrateReportAction } from "@/app/(app)/informes/narrativa-actions";
import { Button } from "@/components/ui/button";

/** Pide a Claude la narrativa del informe. Solo al pulsar: cuesta una petición al asistente. */
export function NarrativeButton({ slug, desde, hasta, empresa, hasSaved, disabled }: { slug: string; desde: string; hasta: string; empresa: number | null; hasSaved: boolean; disabled?: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () =>
    start(async () => {
      setError(null);
      const result = await narrateReportAction({ slug, desde, hasta, empresa });
      if (result.ok) router.refresh();
      else setError(result.message);
    });
  return (
    <div className="grid justify-items-end gap-1 print:hidden">
      <Button type="button" size="sm" variant={hasSaved ? "outline" : "default"} onClick={run} disabled={pending || Boolean(disabled)} title={disabled}>
        <Sparkles aria-hidden />
        {pending ? "Redactando…" : hasSaved ? "Volver a redactar" : "Redactar con Claude"}
      </Button>
      <p role="status" aria-live="polite" className="max-w-[40ch] text-right text-xs text-muted-foreground empty:hidden">
        {pending ? "Claude está redactando y la app verifica cada afirmación…" : (error ?? disabled)}
      </p>
    </div>
  );
}
