"use client";

import { Check, Copy } from "lucide-react";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { DraftRow } from "@/lib/linkedin";
import { APPROACHES, LENGTHS } from "@/lib/linkedin-check";
import { cn } from "@/lib/utils";

import { chooseAction, discardAction, publishAction } from "./actions";

const box = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Los tres borradores, editables. Elegir uno lo guarda y lo copia; publicar se hace en LinkedIn. */
export function Drafts({ draft }: { draft: DraftRow }) {
  const max = LENGTHS[draft.entrada.longitud];
  const [texts, setTexts] = useState(() => draft.salida.borradores.map((b, i) => (draft.elegido === i && draft.texto_final ? draft.texto_final : b.texto_publicable)));
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const recommended = draft.salida.indice_recomendado;

  function choose(index: number) {
    start(async () => {
      try {
        await navigator.clipboard.writeText(texts[index]!);
      } catch {
        // Sin permiso de portapapeles: se guarda igualmente y se puede copiar a mano.
      }
      const result = await chooseAction(draft.id, index, texts[index]!);
      setMessage(result.ok ? (result.message ?? "Guardado.") : result.message);
    });
  }

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 lg:grid-cols-3">
        {draft.salida.borradores.map((item, index) => {
          const chosen = draft.elegido === index;
          const length = texts[index]!.length;
          return (
            <article key={index} aria-labelledby={`b-${index}`} className={cn("grid min-w-0 content-start gap-3 rounded-xl border bg-card p-4", chosen && "border-primary")}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 id={`b-${index}`} className="text-sm font-semibold">
                  {APPROACHES[item.enfoque]}
                </h3>
                {index === recommended ? <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Recomendado</span> : null}
                {chosen ? <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium">Elegido · versión {draft.version}</span> : null}
              </div>
              <label className="grid gap-1">
                <span className="sr-only">Texto del borrador {index + 1}</span>
                <textarea
                  value={texts[index]}
                  onChange={(event) => setTexts((current) => current.map((t, i) => (i === index ? event.target.value : t)))}
                  rows={12}
                  className={cn(box, "leading-relaxed")}
                />
              </label>
              <p className={cn("text-xs", length > max ? "text-destructive" : "text-muted-foreground")}>
                {length} de {max} caracteres · {item.formato}
              </p>
              {item.hechos_utilizados.length ? <p className="text-xs text-muted-foreground">Usa: {item.hechos_utilizados.join(" · ")}</p> : null}
              <Button type="button" size="sm" variant={chosen ? "outline" : "default"} disabled={pending || length > 3000} onClick={() => choose(index)}>
                {chosen ? <Check aria-hidden /> : <Copy aria-hidden />}
                {chosen ? "Guardar cambios y copiar" : "Elegir y copiar"}
              </Button>
            </article>
          );
        })}
      </div>
      <p role="status" aria-live="polite" className="text-sm empty:hidden">
        {message}
      </p>
      <section aria-labelledby="interno" className="grid gap-1 rounded-xl border border-dashed p-4 text-sm">
        <h3 id="interno" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Solo para ti, no se publica
        </h3>
        <p>
          <span className="font-medium">Por qué el recomendado: </span>
          {draft.salida.motivo}
        </p>
        <p>
          <span className="font-medium">Qué medir: </span>
          {draft.salida.metrica_de_resultado}
        </p>
      </section>
      {draft.elegido !== null ? <Publish draft={draft} /> : null}
      {draft.estado !== "descartado" && draft.estado !== "publicado" ? (
        <div>
          <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => start(async () => setMessage((await discardAction(draft.id)).message ?? null))}>
            Descartar los tres
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Publish({ draft }: { draft: DraftRow }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        start(async () => {
          const result = await publishAction(draft.id, String(form.get("enlace") ?? ""), String(form.get("campana") ?? ""));
          setMessage(result.ok ? (result.message ?? null) : result.message);
        });
      }}
      className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end"
    >
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Enlace público, después de publicar
        <input name="enlace" type="url" required defaultValue={draft.enlace ?? ""} placeholder="https://www.linkedin.com/posts/…" className={box} />
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-medium">
        Campaña (opcional)
        <input name="campana" maxLength={120} defaultValue={draft.campana ?? ""} className={box} />
      </label>
      <Button type="submit" variant="outline" disabled={pending}>
        {draft.estado === "publicado" ? "Actualizar" : "Marcar como publicada"}
      </Button>
      <p role="status" aria-live="polite" className="text-sm empty:hidden sm:col-span-3">
        {message}
      </p>
    </form>
  );
}
