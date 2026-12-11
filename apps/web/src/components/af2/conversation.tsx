"use client";

import { useRef, useState } from "react";

import { askAnalysis, recordStatement } from "@/app/(app)/analisis-financiero/actions";
import { Button } from "@/components/ui/button";
import {
  ACTION_LABELS,
  type Action,
  type ChatMessage,
  type WeekSelection,
  calcAnswer,
  explainAnswer,
  openingMessage,
  parseAmount,
  scenarioAnswer,
  statementAck,
} from "@/lib/af2-conversation";
import type { Statement } from "@/lib/af2";
import { formatDate, formatEurosExact, formatInteger } from "@/lib/format";
import type { Explanation } from "@/lib/af2-explanation";
import type { Af2Package } from "@/lib/af2-package";
import { cn } from "@/lib/utils";

const QUESTION_MAX = 500;

/** Una declaración anterior, como línea de la conversación: lo que dijo y la cantidad o fecha que dio. */
function statementMessage(statement: Statement, id: number): ChatMessage {
  const rows: { label: string; value: string }[] = [];
  if (statement.magnitud !== null && statement.unidad === "moneda") rows.push({ label: "Cantidad", value: formatEurosExact(statement.magnitud) });
  if (statement.magnitud !== null && statement.unidad === "dias") rows.push({ label: "Días", value: formatInteger(Number(statement.magnitud)) });
  if (statement.fecha_referida) rows.push({ label: "Fecha", value: formatDate(statement.fecha_referida) });
  return { id, role: "user", text: `Declaración anterior: ${statement.texto}. Solo vale para esta conversación.`, rows };
}

/**
 * Conversación del análisis. Las acciones y las respuestas salen del paquete de la ejecución abierta:
 * la empresa es la del análisis, no la del selector. Las respuestas libres las redacta Claude con
 * marcadores y el servidor comprueba cada cifra; lo que la persona registra no cambia el análisis.
 */
export function ConversationPanel({
  pkg,
  explanation,
  week,
  onClearWeek,
  statements,
  className,
}: {
  pkg: Af2Package;
  explanation: Explanation | null;
  week: WeekSelection | null;
  onClearWeek: () => void;
  statements: Statement[];
  className?: string;
}) {
  // Primer estado: el mensaje de apertura y las declaraciones anteriores, con sus identificadores.
  const [start] = useState(() => {
    let id = 1;
    const opening = openingMessage(pkg, explanation, id++);
    const previous = statements.map((item) => statementMessage(item, id++));
    return { messages: [opening, ...previous], next: id };
  });
  const nextId = useRef(start.next);
  const [messages, setMessages] = useState<ChatMessage[]>(start.messages);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const push = (...items: ChatMessage[]) => setMessages((previous) => [...previous, ...items]);
  const note = (text: string): ChatMessage => ({ id: nextId.current++, role: "assistant", text });

  const ask = async (action: Action) => {
    const user: ChatMessage = {
      id: nextId.current++,
      role: "user",
      text: action === "calc" && week ? `${ACTION_LABELS.calc} de ${week.label.toLowerCase()}` : ACTION_LABELS[action],
    };
    const id = nextId.current++;
    const answer =
      action === "explain" ? explainAnswer(pkg, explanation, id) : action === "calc" ? calcAnswer(pkg, week, id) : scenarioAnswer(id);
    push(user, answer);
  };

  const submit = async () => {
    const text = question.trim();
    if (!text || pending) return;
    setPending(true);
    setQuestion("");
    const user: ChatMessage = { id: nextId.current++, role: "user", text };
    push(user);
    const result = await askAnalysis(pkg.run_id, text, week?.label ?? null);
    setPending(false);
    if (!result.ok) {
      push(note(result.message));
      return;
    }
    const { answer } = result;
    const id = nextId.current++;
    const rows = answer.limitaciones.map((item) => ({ label: "Lo que no se puede afirmar", value: item }));
    push({
      id,
      role: "assistant",
      text: answer.aviso ? `${answer.texto} ${answer.aviso}` : answer.texto,
      rows: rows.length ? rows : undefined,
      clarification: answer.aclaracion
        ? { pregunta: answer.aclaracion.pregunta, porQue: answer.aclaracion.por_que, desbloquea: answer.aclaracion.desbloquea, opciones: answer.aclaracion.opciones }
        : undefined,
    });
  };

  /** Registra lo que la persona dice en una aclaración: una opción, una cantidad o una fecha. */
  const register = async (messageId: number, index: number, label: string, kind: "opcion" | "importe" | "fecha") => {
    const key = `${messageId}-${index}`;
    const raw = (values[key] ?? "").trim();
    let request: { texto: string; magnitud: string | null; unidad: "moneda" | "dias" | "fecha" | null; fecha_referida: string | null };
    let shown: string;
    if (kind === "importe") {
      const amount = parseAmount(raw);
      if (amount === null) {
        push(note("Escribe una cantidad en euros, por ejemplo 40.000,50."));
        return;
      }
      request = { texto: label, magnitud: amount, unidad: "moneda", fecha_referida: null };
      shown = `${label}: ${formatEurosExact(amount)}`;
    } else if (kind === "fecha") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        push(note("Elige una fecha."));
        return;
      }
      request = { texto: label, magnitud: null, unidad: "fecha", fecha_referida: raw };
      shown = `${label}: ${formatDate(raw)}`;
    } else {
      request = { texto: label, magnitud: null, unidad: null, fecha_referida: null };
      shown = label;
    }
    setSaving(key);
    const result = await recordStatement(pkg.run_id, request);
    setSaving(null);
    if (!result.ok) {
      push(note(result.message));
      return;
    }
    push({ id: nextId.current++, role: "user", text: shown }, statementAck(label, nextId.current++));
  };

  const dontKnow = () => {
    push(
      { id: nextId.current++, role: "user", text: "No lo sé" },
      note("Sin ese dato, la respuesta mantiene la incertidumbre que se ha dicho. Puedo seguir con lo que sí se sabe."),
    );
  };

  return (
    <section aria-labelledby="conversacion-titulo" className={cn("grid min-w-0 gap-4 rounded-xl border bg-card p-5", className)}>
      <header className="grid gap-2">
        <h2 id="conversacion-titulo" className="text-base font-semibold tracking-tight">
          Conversación sobre el análisis
        </h2>
        <p className="text-[13px] text-muted-foreground">{pkg.perimetro.empresa} · corte del {formatDate(pkg.corte)}</p>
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
              {message.clarification ? (
                <div role="group" aria-label="Aclaración" className="grid gap-2 border-t pt-3">
                  <p className="text-[15px] font-medium">{message.clarification.pregunta}</p>
                  <p className="text-[13px] text-muted-foreground">{message.clarification.porQue} {message.clarification.desbloquea}</p>
                  <div className="grid gap-2">
                    {message.clarification.opciones.map((option, index) => {
                      const key = `${message.id}-${index}`;
                      if (option.tipo === "opcion") {
                        return (
                          <Button key={key} type="button" size="sm" variant="outline" className="justify-start" disabled={saving !== null} onClick={() => register(message.id, index, option.etiqueta, "opcion")}>
                            {option.etiqueta}
                          </Button>
                        );
                      }
                      return (
                        <div key={key} className="flex flex-wrap items-end gap-2">
                          <label className="grid min-w-0 flex-1 gap-1 text-[13px] font-medium">
                            {option.etiqueta}
                            <input
                              type={option.tipo === "fecha" ? "date" : "text"}
                              inputMode={option.tipo === "importe" ? "decimal" : undefined}
                              value={values[key] ?? ""}
                              onChange={(event) => setValues((previous) => ({ ...previous, [key]: event.target.value }))}
                              placeholder={option.tipo === "importe" ? "40.000,50" : undefined}
                              className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                            />
                          </label>
                          <Button type="button" size="sm" disabled={saving !== null} onClick={() => register(message.id, index, option.etiqueta, option.tipo)}>
                            Registrar<span className="sr-only"> {option.etiqueta}</span>
                          </Button>
                        </div>
                      );
                    })}
                    <Button type="button" size="sm" variant="ghost" className="justify-start" onClick={dontKnow}>
                      No lo sé
                    </Button>
                  </div>
                </div>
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
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="grid gap-2 border-t pt-4"
      >
        <label htmlFor="conversacion-pregunta" className="text-[13px] font-medium">
          Tu pregunta
        </label>
        <textarea
          id="conversacion-pregunta"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={QUESTION_MAX}
          rows={2}
          aria-describedby="conversacion-pregunta-nota"
          placeholder="¿Me llega para las nóminas?"
          disabled={pending}
          className="w-full resize-none rounded-md border border-input bg-card px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-70"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p id="conversacion-pregunta-nota" className="text-[13px] text-muted-foreground">
            La respuesta sale de los datos de este análisis. Lo que digas no cambia sus cifras.
          </p>
          <Button type="submit" size="sm" disabled={pending || question.trim().length === 0} aria-busy={pending}>
            {pending ? "Consultando…" : "Preguntar"}
          </Button>
        </div>
      </form>
    </section>
  );
}
