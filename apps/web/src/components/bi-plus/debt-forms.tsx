"use client";

import { useActionState, useState } from "react";

import { cancelDebtEventAction, createDebtEventAction, type FiscalActionState } from "@/app/(app)/bi-plus/fiscalidad/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Status({ state }: { state: FiscalActionState }) {
  return (
    <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
      {state?.message ?? ""}
    </span>
  );
}

/** Pago, compensación, aplazamiento o ajuste de una deuda. Referencia y evidencia son obligatorias. */
export function DebtEventForm({ empresa, ejercicio, periodos, today }: { empresa: number; ejercicio: number; periodos: { value: string; label: string }[]; today: string }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(createDebtEventAction, null);
  const [kind, setKind] = useState("pago");
  return (
    <form action={action} aria-label="Registrar un evento de la deuda" className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="empresa" value={empresa} />
      <input type="hidden" name="ejercicio" value={ejercicio} />
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
        Declaración
        <select name="periodo_modelo" required className={field}>
          {periodos.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Qué ha pasado
        <select name="tipo" value={kind} onChange={(event) => setKind(event.target.value)} className={field}>
          <option value="pago">Pago</option>
          <option value="compensacion">Compensación</option>
          <option value="aplazamiento">Aplazamiento</option>
          <option value="ajuste">Ajuste de la deuda</option>
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Importe
        <input name="importe" required inputMode="decimal" placeholder="2.000,00" className={cn(field, "text-right tabular-nums")} />
        <span className="text-xs font-normal text-muted-foreground">En euros. Solo un ajuste puede ser negativo.</span>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Fecha
        <input name="fecha" type="date" required max={today} className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Referencia
        <input name="referencia" required minLength={3} maxLength={60} className={field} />
        <span className="text-xs font-normal text-muted-foreground">NRC, carta de pago, número de acuerdo…</span>
      </label>
      {kind === "aplazamiento" ? (
        <label className="grid gap-1 text-[13px] font-medium">
          Nueva fecha de vencimiento
          <input name="vence_nuevo" type="date" required className={field} />
          <span className="text-xs font-normal text-muted-foreground">Un aplazamiento cambia el calendario; no extingue la deuda.</span>
        </label>
      ) : null}
      {kind === "pago" || kind === "compensacion" ? (
        <label className="grid gap-1 text-[13px] font-medium">
          ¿El cargo está acreditado?
          <select name="estado" defaultValue="acreditado" className={field}>
            <option value="acreditado">Sí, el cargo efectivo consta</option>
            <option value="pendiente">No, solo hay una orden o un justificante de intención</option>
          </select>
          <span className="text-xs font-normal text-muted-foreground">Una orden de domiciliación no es el cargo efectivo: un evento pendiente no reduce la deuda.</span>
        </label>
      ) : null}
      {kind === "pago" ? (
        <label className="grid gap-1 text-[13px] font-medium">
          Apunte del extracto bancario (opcional)
          <input name="apunte_banco_id" inputMode="numeric" className={field} />
          <span className="text-xs font-normal text-muted-foreground">Identificador del apunte en Odoo. Se comprueba que es una salida por ese importe; no se empareja por importe.</span>
        </label>
      ) : null}
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
        Evidencia
        <textarea name="evidencia" required minLength={10} maxLength={4000} rows={2} className={cn(field, "h-auto py-2")} />
        <span className="text-xs font-normal text-muted-foreground">Qué documento lo acredita (justificante del cargo, carta de pago, resolución). Sin evidencia no hay evento.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Registrar"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function CancelDebtEvent({ id }: { id: number }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(cancelDebtEventAction, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="grid gap-1 text-xs font-medium">
        Motivo de la anulación
        <input name="motivo" required minLength={10} maxLength={2000} className={cn(field, "w-64")} />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? "Anulando…" : "Anular"}
      </Button>
      <Status state={state} />
    </form>
  );
}
