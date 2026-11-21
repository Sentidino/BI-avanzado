import type { Metadata } from "next";
import { Suspense } from "react";

import { Chat } from "@/components/assistant/chat";

export const metadata: Metadata = { title: "Preguntar" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Preguntar</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Haz una pregunta sobre el negocio y recibe la cifra, una gráfica y cómo se ha calculado.
        </p>
      </header>
      <div className="rounded-xl border bg-card">
        <Suspense fallback={<div className="h-[60vh] animate-pulse rounded-xl bg-muted" />}>
          <Chat className="h-[min(70vh,720px)]" />
        </Suspense>
      </div>
    </div>
  );
}
