"use client";

import { Sparkles } from "lucide-react";

import { useAssistant } from "@/components/assistant/provider";

/** Preguntas de partida para el asistente, que aquí responde como consultor y auditor. */
export function AskExpert({ questions }: { questions: string[] }) {
  const assistant = useAssistant();
  if (!assistant) return null;
  return (
    <section aria-label="Pregunta al experto" className="grid gap-3 rounded-xl border bg-card p-5 print:hidden">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Sparkles aria-hidden className="size-4 text-primary" />
          Pregunta al experto
        </h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">El asistente responde como consultor y auditor con las cifras de esta pantalla. No calcula ni inventa: cada número sale del motor.</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {questions.map((question) => (
          <li key={question}>
            <button
              type="button"
              onClick={() => assistant.ask({ pregunta: question })}
              className="press min-h-11 w-full rounded-lg border bg-background px-3 py-2.5 text-left text-sm outline-none hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {question}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
