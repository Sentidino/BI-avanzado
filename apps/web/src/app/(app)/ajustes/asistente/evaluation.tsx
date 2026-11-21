"use client";

import { Check, Copy, Play, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { EvalResult } from "@/lib/assistant/eval";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

import { evaluateQuestion } from "./actions";

const usd = (value: number) => `${value.toFixed(4).replace(".", ",")} $`;

function Mark({ ok }: { ok: boolean }) {
  return ok ? (
    <Check aria-label="Sí" className="mx-auto size-4 text-status-good" />
  ) : (
    <X aria-label="No" className="mx-auto size-4 text-status-critical" />
  );
}

/** Lanza la batería pregunta a pregunta con la clave de Claude del servidor y enseña el resultado. */
export function Evaluation({ questions }: { questions: { id: number; pregunta: string }[] }) {
  const [results, setResults] = useState<EvalResult[]>([]);
  const [running, setRunning] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async () => {
    setResults([]);
    for (const question of questions) {
      setRunning(question.id);
      try {
        const result = await evaluateQuestion(question.id);
        setResults((current) => [...current, result]);
      } catch {
        setResults((current) => [
          ...current,
          { id: question.id, pregunta: question.pregunta, esperado: null, nombreEsperado: null, respuesta: "", cifra: false, metrica: false, periodo: false, verificada: false, correcta: false, costeUsd: null, tokens: 0, herramientas: 0, error: "La ejecución ha fallado o ha tardado demasiado." },
        ]); // prettier-ignore
      }
    }
    setRunning(null);
  };

  const done = results.length;
  const correct = results.filter((r) => r.correcta).length;
  const unverified = results.filter((r) => !r.verificada && !r.error).length;
  const costs = results.map((r) => r.costeUsd).filter((c): c is number => c !== null);
  const total = costs.reduce((sum, c) => sum + c, 0);
  const summary = {
    correctas: correct,
    de: done,
    cifra: results.filter((r) => r.cifra).length,
    metrica: results.filter((r) => r.metrica).length,
    periodo: results.filter((r) => r.periodo).length,
    sin_verificar: unverified,
    errores: results.filter((r) => r.error).length,
    coste_total_usd: Number(total.toFixed(4)),
    coste_medio_usd: costs.length ? Number((total / costs.length).toFixed(5)) : null,
    fallos: results.filter((r) => !r.correcta).map((r) => ({ id: r.id, pregunta: r.pregunta, esperado: r.esperado, nombre: r.nombreEsperado, respuesta: r.respuesta, cifra: r.cifra, metrica: r.metrica, periodo: r.periodo, error: r.error })),
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={run} disabled={running !== null}>
          <Play aria-hidden />
          {running !== null ? `Ejecutando ${done + 1} de ${questions.length}…` : done ? "Volver a ejecutar" : "Ejecutar las 40 preguntas"}
        </Button>
        {done > 0 && running === null ? (
          <Button
            type="button"
            variant="outline"
            onClick={async () => {
              await navigator.clipboard.writeText(JSON.stringify(summary, null, 2));
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            <Copy aria-hidden />
            {copied ? "Copiado" : "Copiar el resultado"}
          </Button>
        ) : null}
        <p className="text-[13px] text-muted-foreground">Cada ejecución consume de vuestra cuenta de Anthropic.</p>
      </div>

      {done > 0 ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Correctas", `${correct} de ${done}`, correct >= 36 || running !== null],
            ["Sin verificar", String(unverified), unverified === 0],
            ["Coste medio", costs.length ? usd(total / costs.length) : "—", true],
            ["Coste total", costs.length ? usd(total) : "—", true],
          ].map(([label, value, good]) => (
            <div key={String(label)} className="rounded-xl border bg-card p-4">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className={cn("mt-1 text-xl font-semibold tracking-tight", !good && "text-destructive")}>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {done > 0 ? (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="tabular w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">Pregunta</th>
                <th scope="col" className="px-2 py-2 text-center font-medium">Cifra</th>
                <th scope="col" className="px-2 py-2 text-center font-medium">Métrica</th>
                <th scope="col" className="px-2 py-2 text-center font-medium">Periodo</th>
                <th scope="col" className="px-2 py-2 text-center font-medium">Verificada</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {results.map((result) => (
                <tr key={result.id} className={cn(!result.correcta && "bg-destructive/5")}>
                  <td className="max-w-md px-4 py-2">
                    <details>
                      <summary className="cursor-pointer outline-none focus-visible:underline">
                        {result.id}. {result.pregunta}
                      </summary>
                      <p className="mt-1 text-[13px] whitespace-pre-wrap text-muted-foreground">
                        {result.error ? `Error: ${result.error}` : result.respuesta || "Sin respuesta."}
                        {result.esperado !== null ? `\nEsperado: ${result.esperado}${result.nombreEsperado ? ` (${result.nombreEsperado})` : ""}` : ""}
                      </p>
                    </details>
                  </td>
                  <td className="px-2 py-2"><Mark ok={result.cifra} /></td>
                  <td className="px-2 py-2"><Mark ok={result.metrica} /></td>
                  <td className="px-2 py-2"><Mark ok={result.periodo} /></td>
                  <td className="px-2 py-2"><Mark ok={result.verificada} /></td>
                  <td className="px-4 py-2 text-right">{formatInteger(result.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
