"use client";

import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { Author } from "@/lib/linkedin";
import { LENGTH_LABELS, OBJECTIVES, type Length, type Objective } from "@/lib/linkedin-check";

import { generateAction } from "./actions";

const input = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1 text-sm font-medium">
      {label}
      {children}
      {hint ? <span className="text-xs font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

/** Encargo de tres borradores. Nada se envía a Claude hasta pulsar «Generar». */
export function NewForm({ authors }: { authors: Author[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<{ message: string; errores?: string[] } | null>(null);
  const [hechos, setHechos] = useState("");

  function submit(form: FormData) {
    setError(null);
    const data = {
      autor_id: Number(form.get("autor_id")),
      publico: String(form.get("publico") ?? ""),
      sector: String(form.get("sector") ?? ""),
      objetivo: String(form.get("objetivo") ?? "") as Objective,
      tema: String(form.get("tema") ?? ""),
      pregunta_mercado: String(form.get("pregunta_mercado") ?? ""),
      hechos: String(form.get("hechos") ?? ""),
      hechos_autorizados: form.get("hechos_autorizados") === "on",
      longitud: String(form.get("longitud") ?? "media") as Length,
    };
    start(async () => {
      const result = await generateAction(data);
      if (result.ok && result.id) router.push(`/crm/linkedin?id=${result.id}`);
      else if (!result.ok) setError({ message: result.message, errores: result.errores });
    });
  }

  return (
    // onSubmit y no action: si el encargo se rechaza, lo escrito no se pierde.
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit(new FormData(event.currentTarget));
      }}
      className="grid gap-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Autor">
          <select name="autor_id" required className={input} defaultValue={authors[0]?.id}>
            {authors.map((author) => (
              <option key={author.id} value={author.id}>
                {author.nombre} ({author.tipo === "persona" ? "perfil personal" : "página de empresa"})
              </option>
            ))}
          </select>
        </Field>
        <Field label="Objetivo">
          <select name="objetivo" className={input} defaultValue="abrir_conversacion">
            {Object.entries(OBJECTIVES).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Público" hint="Quién decide o sufre el problema. Ejemplo: gerencia de obradores.">
          <input name="publico" required minLength={3} maxLength={200} className={input} />
        </Field>
        <Field label="Sector">
          <input name="sector" required minLength={2} maxLength={120} className={input} />
        </Field>
      </div>
      <Field label="Tema" hint="Generalizado: sin nombres de clientes ni prospectos, sin importes ni negociaciones.">
        <input name="tema" required minLength={5} maxLength={300} className={input} />
      </Field>
      <Field label="Pregunta real del mercado (opcional)" hint="Una pregunta que os hacen, sin decir quién.">
        <textarea name="pregunta_mercado" maxLength={500} rows={2} className={input} />
      </Field>
      <Field label="Hechos o materiales autorizados para difusión (opcional)" hint="Solo lo que se puede publicar: cifras, testimonios o casos aprobados. Son las únicas cifras que podrá usar Claude.">
        <textarea name="hechos" maxLength={2000} rows={3} className={input} value={hechos} onChange={(event) => setHechos(event.target.value)} />
      </Field>
      {hechos.trim() ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="hechos_autorizados" className="mt-0.5 size-4" required />
          Confirmo que estos hechos están autorizados para su difusión.
        </label>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Longitud">
          <select name="longitud" className={input} defaultValue="media">
            {Object.entries(LENGTH_LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Button type="submit" disabled={pending}>
          <Sparkles aria-hidden />
          {pending ? "Generando…" : "Generar tres borradores"}
        </Button>
      </div>
      <div role="status" aria-live="polite" className="text-sm empty:hidden">
        {pending ? "Revisando el encargo y preparando los borradores…" : null}
        {error ? (
          <div className="grid gap-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-destructive">
            <p>{error.message}</p>
            {error.errores?.length ? (
              <ul className="list-disc pl-5">
                {error.errores.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </form>
  );
}
