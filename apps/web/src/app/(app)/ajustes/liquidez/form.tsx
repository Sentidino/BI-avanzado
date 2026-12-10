"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { LIQUIDITY_KINDS, LIQUIDITY_LABELS, type LiquidityKind } from "@/lib/liquidity-forms";
import { cn } from "@/lib/utils";

import { addItem, retireItem, type LiquidityState } from "./actions";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const label = "grid gap-1 text-[13px] font-medium";
const hint = "font-normal text-muted-foreground";

const AMOUNT_LABEL: Record<LiquidityKind, string> = {
  reserva: "Caja mínima a conservar (€)",
  linea: "Límite de la línea (€)",
  restringida: "Importe que no se puede usar (€)",
};
const AMOUNT_HINT: Record<LiquidityKind, string> = {
  reserva: "El colchón que quieres mantener siempre en el banco. Una reserva nueva sustituye a la anterior desde su fecha.",
  linea: "El máximo que el banco se ha comprometido a prestar.",
  restringida: "Saldo de bancos pignorado, en garantía o reservado por contrato.",
};
const NAME_PLACEHOLDER: Record<LiquidityKind, string> = {
  reserva: "Reserva operativa",
  linea: "Póliza del banco…",
  restringida: "Depósito en garantía…",
};

function Status({ state }: { state: LiquidityState }) {
  if (!state) return null;
  return (
    <p role="status" className={cn("text-sm", state.ok ? "text-foreground" : "text-destructive")}>
      {state.message}
    </p>
  );
}

/** Alta de una reserva, una línea o una caja restringida de la empresa que se está mirando. */
export function AddForm({ companyId, today }: { companyId: number; today: string }) {
  const [state, action, pending] = useActionState<LiquidityState, FormData>(addItem, null);
  const [kind, setKind] = useState<LiquidityKind>("reserva");
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="empresa" value={companyId} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className={label}>
          Qué quieres registrar
          <select name="tipo" value={kind} onChange={(event) => setKind(event.target.value as LiquidityKind)} className={field}>
            {LIQUIDITY_KINDS.map((item) => (
              <option key={item} value={item}>
                {LIQUIDITY_LABELS[item]}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Nombre
          <input name="nombre" maxLength={120} placeholder={NAME_PLACEHOLDER[kind]} className={field} />
          <span className={hint}>Para reconocerlo en la lista. Si lo dejas vacío, se usa el tipo.</span>
        </label>
        <label className={label}>
          {AMOUNT_LABEL[kind]}
          <input name="importe" required inputMode="decimal" placeholder="150.000,00" className={cn(field, "tabular-nums")} />
          <span className={hint}>{AMOUNT_HINT[kind]}</span>
        </label>
        {kind === "linea" ? (
          <label className={label}>
            Ya dispuesto (€)
            <input name="dispuesto" inputMode="decimal" placeholder="0,00" className={cn(field, "tabular-nums")} />
            <span className={hint}>Lo que ya has usado de la línea. Lo disponible es el límite menos esto.</span>
          </label>
        ) : null}
        <label className={label}>
          Vale desde
          <input type="date" name="vigente_desde" required defaultValue={today} className={cn(field, "tabular-nums")} />
        </label>
        <label className={label}>
          {kind === "linea" ? "Vencimiento" : "Vale hasta"}
          <input type="date" name="vigente_hasta" className={cn(field, "tabular-nums")} />
          <span className={hint}>{kind === "linea" ? "Después de esa fecha la línea deja de contar." : "Vacío: sin fecha de fin."}</span>
        </label>
        <label className={cn(label, "sm:col-span-2 lg:col-span-3")}>
          Nota
          <input name="nota" maxLength={300} className={field} />
        </label>
      </div>
      {kind === "linea" ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="elegible" defaultChecked className="mt-0.5 size-4 rounded border-input" />
          <span>
            La línea está comprometida y se puede disponer de ella
            <span className={cn(hint, "block text-[13px]")}>Si está en negociación o sujeta a condiciones que no se cumplen, desmárcalo: se verá en la lista, pero no contará como liquidez.</span>
          </span>
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

/** Botón de retirar un dato. No borra: deja de contar y queda en el historial. */
export function RetireButton({ id, name }: { id: number; name: string }) {
  const [state, action, pending] = useActionState<LiquidityState, FormData>(retireItem, null);
  return (
    <form action={action} className="flex items-center justify-end gap-2">
      <input type="hidden" name="id" value={id} />
      {state && !state.ok ? <Status state={state} /> : null}
      <Button type="submit" variant="outline" size="sm" disabled={pending} aria-label={`Retirar ${name}`}>
        {pending ? "Retirando…" : "Retirar"}
      </Button>
    </form>
  );
}
