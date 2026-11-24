"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { DISCARD_REASONS } from "@/lib/crm-alert-text";

import { changeAlertAction, type AlertActionState } from "./actions";

/** Botones de una tarjeta. Cambian el estado del aviso en la app; lo hecho se registra en Odoo. */
export function CardActions({ ids, label }: { ids: number[]; label: string }) {
  const [state, action, pending] = useActionState<AlertActionState, FormData>(changeAlertAction, null);
  const [mode, setMode] = useState<"none" | "posponer" | "descartar">("none");
  const value = ids.join(",");
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <form action={action}>
          <input type="hidden" name="ids" value={value} />
          <input type="hidden" name="estado" value="realizado" />
          <Button type="submit" size="sm" disabled={pending} aria-label={`Marcar como hecho: ${label}`}>
            Hecho
          </Button>
        </form>
        <Button type="button" size="sm" variant="outline" disabled={pending} aria-expanded={mode === "posponer"} onClick={() => setMode(mode === "posponer" ? "none" : "posponer")}>
          Posponer
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={pending} aria-expanded={mode === "descartar"} onClick={() => setMode(mode === "descartar" ? "none" : "descartar")}>
          Descartar
        </Button>
      </div>
      {mode === "posponer" ? (
        <form action={action} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="ids" value={value} />
          <input type="hidden" name="estado" value="pospuesto" />
          <label className="grid gap-1 text-xs text-muted-foreground">
            Hasta
            <select name="hasta" defaultValue="manana" className="h-8 rounded-md border bg-background px-2 text-sm text-foreground">
              <option value="manana">Mañana</option>
              <option value="lunes">El próximo lunes</option>
              <option value="semana">Dentro de una semana</option>
            </select>
          </label>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            Posponer
          </Button>
        </form>
      ) : null}
      {mode === "descartar" ? (
        <form action={action} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="ids" value={value} />
          <input type="hidden" name="estado" value="descartado" />
          <label className="grid gap-1 text-xs text-muted-foreground">
            Motivo
            <select name="motivo" required defaultValue="" className="h-8 rounded-md border bg-background px-2 text-sm text-foreground">
              <option value="" disabled>
                Elige uno
              </option>
              {DISCARD_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {reason}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            Descartar
          </Button>
        </form>
      ) : null}
      {state && !state.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      ) : null}
    </div>
  );
}
