"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import type { Author } from "@/lib/linkedin";

import { saveAuthorAction } from "./actions";

const box = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Autores del cliente: personas o la página de la empresa, con su voz. Solo administración. */
export function Authors({ authors }: { authors: Author[] }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const save = (author: Parameters<typeof saveAuthorAction>[0], form?: HTMLFormElement) =>
    start(async () => {
      const result = await saveAuthorAction(author);
      setMessage(result.ok ? (result.message ?? null) : result.message);
      // Solo se vacía el formulario si se ha guardado.
      if (result.ok) form?.reset();
    });
  return (
    <div className="grid gap-4">
      {authors.length ? (
        <ul className="grid gap-2">
          {authors.map((author) => (
            <li key={author.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="font-medium">{author.nombre}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {author.tipo === "persona" ? "perfil personal" : "página de empresa"}
                  {author.activo ? "" : " · desactivado"}
                  {author.voz ? ` · ${author.voz.slice(0, 80)}${author.voz.length > 80 ? "…" : ""}` : ""}
                </span>
              </span>
              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => save({ ...author, activo: !author.activo })}>
                {author.activo ? "Desactivar" : "Activar"}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const element = event.currentTarget;
          const form = new FormData(element);
          save({ nombre: String(form.get("nombre") ?? ""), tipo: String(form.get("tipo") ?? "persona"), voz: String(form.get("voz") ?? ""), activo: true }, element);
        }}
        className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] sm:items-end"
      >
        <label className="grid gap-1 text-sm font-medium">
          Nombre
          <input name="nombre" required minLength={2} maxLength={120} className={box} placeholder="Eugenia, o el nombre de la empresa" />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Tipo
          <select name="tipo" className={box} defaultValue="persona">
            <option value="persona">Perfil personal (primera persona)</option>
            <option value="empresa">Página de empresa (voz de equipo)</option>
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium sm:col-span-2">
          Voz (opcional)
          <textarea name="voz" maxLength={1000} rows={2} className={box} placeholder="Cercana, concreta, sin tecnicismos; pregunta más de lo que afirma." />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button type="submit" size="sm" disabled={pending}>
            Añadir autor
          </Button>
          <p role="status" aria-live="polite" className="text-sm empty:hidden">
            {message}
          </p>
        </div>
      </form>
    </div>
  );
}
