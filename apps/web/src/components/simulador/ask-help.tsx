"use client";

import { MessageCircleQuestion } from "lucide-react";
import { useId } from "react";

import { useAssistant } from "@/components/assistant/provider";

export const LAB_QUESTIONS = [
  "¿Qué ha cambiado y por qué?",
  "¿Por qué baja tanto la caja en el mes más bajo?",
  "¿Qué palanca me conviene probar para mejorar la caja?",
  "Explícame el resultado y la caja como si no supiera de finanzas.",
];

export const WIZARD_QUESTIONS = [
  "¿Qué tengo que poner en este paso?",
  "¿Dónde pongo la paga extra?",
  "¿Qué es el coste de empresa y cómo lo calculo?",
  "No sé este dato: ¿qué hago?",
];

type Props = {
  questions: string[];
  /** Palancas que tiene el usuario movidas ahora (solo en el laboratorio): Claude las lee con el motor. */
  palancas?: Record<string, unknown>;
};

/**
 * «Pregúntame» del simulador (SIM-7b): preguntas de partida para el asistente, que aquí explica el plan
 * y guía la entrada de datos. No calcula ni inventa: cada cifra sale del motor y pasa el verificador.
 * Solo se pinta si el cliente tiene la ayuda activada y hay clave de Claude; sin ella el módulo
 * funciona entero.
 */
export function AskHelp({ questions, palancas }: Props) {
  const assistant = useAssistant();
  const titleId = useId();
  if (!assistant) return null;
  return (
    <section aria-labelledby={titleId} className="grid gap-3 rounded-xl border bg-card p-5 print:hidden">
      <div>
        <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <MessageCircleQuestion aria-hidden className="size-4 text-primary" />
          Pregúntame
        </h2>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">Te explico el plan y te guío al rellenarlo. No calculo ni invento: cada cifra sale del motor y se comprueba antes de enseñártela.</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {questions.map((question) => (
          <li key={question}>
            <button
              type="button"
              onClick={() => assistant.ask({ pregunta: question, ...(palancas ? { palancas } : {}) })}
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
