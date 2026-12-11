"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  ACTION_LABELS,
  type Action,
  type ChatMessage,
  type WeekSelection,
  calcAnswer,
  explainAnswer,
  openingMessage,
  scenarioAnswer,
} from "@/lib/af2-conversation";
import type { Explanation } from "@/lib/af2-explanation";
import type { Af2Package } from "@/lib/af2-package";
import { cn } from "@/lib/utils";

const INPUT_NOTE = "Las preguntas libres llegan con la siguiente entrega. De momento, usa las acciones de arriba.";

/**
 * Conversación del análisis: el texto lo sale del paquete y de la explicación guardada, nunca de un
 * modelo. Las acciones se aplican a la semana elegida, si hay una, y la conversación lo dice.
 */
export function ConversationPanel({
  pkg,
  explanation,
  week,
  onClearWeek,
  className,
}: {
  pkg: Af2Package;
  explanation: Explanation | null;
  week: WeekSelection | null;
  onClearWeek: () => void;
  className?: string;
}) {
  const nextId = useRef(1);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [openingMessage(pkg, explanation, 0)]);

  const ask = (action: Action) => {
    const question: ChatMessage = {
      id: nextId.current++,
      role: "user",
      text: action === "calc" && week ? `${ACTION_LABELS.calc} de ${week.label.toLowerCase()}` : ACTION_LABELS[action],
    };
    const id = nextId.current++;
    const answer =
      action === "explain" ? explainAnswer(pkg, explanation, id) : action === "calc" ? calcAnswer(pkg, week, id) : scenarioAnswer(id);
    setMessages((previous) => [...previous, question, answer]);
  };

  return (
    <section aria-labelledby="conversacion-titulo" className={cn("grid min-w-0 gap-4 rounded-xl border bg-card p-5", className)}>
      <header className="grid gap-2">
        <h2 id="conversacion-titulo" className="text-base font-semibold tracking-tight">
          Conversación sobre el análisis
        </h2>
        {week ? (
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <span>
              Hablamos de <strong className="font-medium text-foreground">{week.label}</strong>, hasta el {week.date}.
            </span>
            <button type="button" onClick={onClearWeek} className="rounded-sm underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              Quitar la selección
            </button>
          </p>
        ) : (
          <p className="text-[13px] text-muted-foreground">Sin semana elegida: hablamos del análisis completo. Elige una semana en la gráfica o en la lista.</p>
        )}
      </header>

      {/* Área con desplazamiento: se puede recorrer con teclado y su nombre dice qué es. */}
      <div role="log" aria-live="polite" aria-label="Mensajes" tabIndex={0} className="max-h-[28rem] min-w-0 overflow-y-auto rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      <ol className="grid min-w-0 gap-3 pr-1">
        {messages.map((message) => (
          <li key={message.id} className={cn("grid min-w-0 gap-2 rounded-lg p-3 text-[15px] leading-relaxed", message.role === "user" ? "ml-8 bg-secondary" : "mr-4 border")}>
            <span className="text-[12px] font-medium text-muted-foreground">{message.role === "user" ? "Tú" : "Análisis"}</span>
            <p>{message.text}</p>
            {message.rows?.length ? (
              <dl className="grid gap-1.5 border-t pt-2 text-[14px]">
                {message.rows.map((row, index) => (
                  <div key={`${row.label}-${index}`} className="grid gap-0.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:gap-3">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="tabular break-words">{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </li>
        ))}
      </ol>
      </div>

      <div role="group" aria-label="Qué quieres saber" className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => ask("explain")}>
          {ACTION_LABELS.explain}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => ask("calc")}>
          {week ? `${ACTION_LABELS.calc} de esta semana` : ACTION_LABELS.calc}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => ask("scenario")}>
          {ACTION_LABELS.scenario}
        </Button>
      </div>

      <form
        onSubmit={(event) => event.preventDefault()}
        className="grid gap-2 border-t pt-4"
      >
        <label htmlFor="conversacion-pregunta" className="text-[13px] font-medium">
          Tu pregunta
        </label>
        <textarea
          id="conversacion-pregunta"
          disabled
          rows={2}
          aria-describedby="conversacion-pregunta-nota"
          placeholder="Escribe tu pregunta…"
          className="w-full resize-none rounded-md border border-input bg-muted/40 px-2.5 py-2 text-sm outline-none disabled:cursor-not-allowed disabled:opacity-70"
        />
        <p id="conversacion-pregunta-nota" className="text-[13px] text-muted-foreground">
          {INPUT_NOTE}
        </p>
      </form>
    </section>
  );
}
