"use client";

import { Copy, Upload } from "lucide-react";
import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { applyBiPlusTemplate, applyTemplate, importReport, removeReport, restoreVersion, type ReportActionState } from "./actions";
import { duplicateReport, type SaveResult } from "./editor-actions";

function Result({ state }: { state: ReportActionState }) {
  if (!state) return null;
  return (
    <div role="status" className={cn("text-[13px]", state.ok ? "text-muted-foreground" : "text-destructive")}>
      <p className="font-medium">{state.message}</p>
      {state.errores?.length ? (
        <ul className="mt-1 list-disc pl-4">
          {state.errores.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ImportForm() {
  const [state, action, pending] = useActionState<ReportActionState, FormData>(importReport, null);
  return (
    <form action={action} className="grid gap-3">
      <label className="grid gap-1.5 text-sm font-medium">
        Archivo JSON del informe
        <input
          type="file"
          name="archivo"
          accept="application/json,.json"
          className="h-10 rounded-md border border-input bg-card px-3 py-2 text-sm font-normal file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-1 file:text-[13px] file:font-medium"
        />
      </label>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          O pegar el JSON
        </summary>
        <textarea
          name="json"
          rows={8}
          spellCheck={false}
          aria-label="JSON del informe"
          className="tabular mt-2 w-full rounded-md border border-input bg-card p-3 font-mono text-[13px] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </details>
      <div className="flex flex-wrap items-start gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          <Upload aria-hidden className="size-3.5" />
          {pending ? "Comprobando…" : "Importar"}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function RestoreButton({ slug, version }: { slug: string; version: number }) {
  const [state, action, pending] = useActionState<ReportActionState, FormData>(restoreVersion, null);
  return (
    <form action={action} className="flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="version" value={version} />
      <Result state={state} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Restaurando…" : "Restaurar"}
      </Button>
    </form>
  );
}

/** Borrar o restablecer pide confirmación: se pierde el historial de versiones. */
export function RemoveButton({ slug, label, warning }: { slug: string; label: string; warning: string }) {
  const [state, action, pending] = useActionState<ReportActionState, FormData>(removeReport, null);
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setAsking(true)}>
          {label}
        </Button>
        <Result state={state} />
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 text-[13px]">
      <input type="hidden" name="slug" value={slug} />
      <span className="text-muted-foreground">{warning}</span>
      <Button type="submit" size="sm" variant="destructive" disabled={pending}>
        {pending ? "Un momento…" : `Sí, ${label.toLowerCase()}`}
      </Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(false)}>
        Cancelar
      </Button>
    </form>
  );
}

/** Copia el informe con otro identificador y abre la copia en el editor. */
export function DuplicateButton({ slug }: { slug: string }) {
  const [state, action, pending] = useActionState<SaveResult | null, FormData>(duplicateReport, null);
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="slug" value={slug} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <Copy aria-hidden className="size-3.5" />
        {pending ? "Copiando…" : "Duplicar"}
      </Button>
      {state && !state.ok ? <span className="text-[13px] text-destructive">{state.message}</span> : null}
    </form>
  );
}

/** Aplica una plantilla de sector: sus informes y métricas quedan creados en este cliente. */
export function ApplyTemplateButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState<ReportActionState, FormData>(applyTemplate, null);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="plantilla" value={id} />
      <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={pending}>
        {pending ? "Aplicando…" : "Aplicar plantilla"}
      </Button>
      <Result state={state} />
    </form>
  );
}

/** Crea el informe de una plantilla de BI+ en este cliente. */
export function ApplyBiPlusTemplateButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState<ReportActionState, FormData>(applyBiPlusTemplate, null);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="plantilla" value={id} />
      <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={pending}>
        {pending ? "Creando…" : "Crear informe"}
      </Button>
      <Result state={state} />
    </form>
  );
}
