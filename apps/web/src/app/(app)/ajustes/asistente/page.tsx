import type { Metadata } from "next";
import { Suspense } from "react";

import { EVAL_QUESTIONS } from "@/lib/assistant/eval-questions";
import { conversationTokenLimit, dailyLimit, usageSummary } from "@/lib/assistant/usage";
import { formatInteger } from "@/lib/format";
import { requireRole } from "@/lib/session";

import { Evaluation } from "./evaluation";

export const metadata: Metadata = { title: "Asistente" };
// Cada pregunta de la batería encadena varias llamadas a Claude y al motor.
export const maxDuration = 120;

async function Settings() {
  const user = await requireRole("cliente_admin");
  const usage = await usageSummary(user.tenantId);
  const configured = Boolean(process.env.ANTHROPIC_API_KEY && process.env.CLAUDE_MODEL);
  const usd = (value: number | null, digits: number) => (value === null ? "—" : `${value.toFixed(digits).replace(".", ",")} $`);
  return (
    <div className="grid gap-8">
      <section className="grid gap-3" aria-labelledby="uso">
        <h2 id="uso" className="text-xl font-semibold tracking-tight">Uso de los últimos 30 días</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Preguntas", formatInteger(usage.preguntas)],
            ["Coste", usd(usage.coste, 2)],
            ["Coste medio por pregunta", usd(usage.costeMedio, 4)],
            ["Tokens", formatInteger(usage.tokens)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border bg-card p-4">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-xl font-semibold tracking-tight">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="max-w-[72ch] text-sm text-muted-foreground">
          Modelo: <strong className="font-medium text-foreground">{process.env.CLAUDE_MODEL || "sin configurar"}</strong>. Límite de{" "}
          {dailyLimit()} preguntas por usuario y día, y de {formatInteger(conversationTokenLimit())} tokens por pregunta. El coste
          se calcula con las tarifas públicas de Anthropic; la factura real es la de vuestra cuenta.
        </p>
      </section>

      <section className="grid gap-3" aria-labelledby="evaluacion">
        <h2 id="evaluacion" className="text-xl font-semibold tracking-tight">Batería de evaluación</h2>
        <p className="max-w-[72ch] text-sm text-muted-foreground">
          Cuarenta preguntas de negocio. Para cada una, el motor calcula la cifra correcta y se comprueba que el asistente la da,
          que ha elegido la métrica y el periodo adecuados y que no hay ninguna cifra sin respaldo. El objetivo es acertar al
          menos 36 y que ninguna quede sin verificar.
        </p>
        {configured ? (
          <Evaluation questions={EVAL_QUESTIONS.map(({ id, pregunta }) => ({ id, pregunta }))} />
        ) : (
          <p className="rounded-xl border bg-card p-4 text-sm">
            Falta configurar <code>ANTHROPIC_API_KEY</code> o <code>CLAUDE_MODEL</code> en el proyecto de la interfaz en Vercel.
          </p>
        )}
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Asistente</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">Uso, coste y calidad de las respuestas del asistente de IA.</p>
      </header>
      <Suspense fallback={<div className="h-72 animate-pulse rounded-xl bg-muted" />}>
        <Settings />
      </Suspense>
    </div>
  );
}
