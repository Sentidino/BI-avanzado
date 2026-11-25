"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { FRAMEWORK_LABELS, FRAMEWORKS, type Framework } from "@/lib/bi-plus-labels";
import { cn } from "@/lib/utils";

import { saveAuditSettingsAction, type AuditSettingsState } from "./actions";

const field =
  "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

export function AuditSettingsForm({ materialidad, marco }: { materialidad: string; marco: Framework }) {
  const [state, action, pending] = useActionState<AuditSettingsState, FormData>(saveAuditSettingsAction, null);
  return (
    <form action={action} className="grid gap-4 sm:max-w-xl">
      <label className="grid gap-1 text-[13px] font-medium">
        Materialidad (€)
        <input name="materialidad" inputMode="decimal" autoComplete="off" defaultValue={materialidad} className={cn(field, "text-right tabular-nums")} />
        <span className="text-xs font-normal text-muted-foreground">
          Importe por debajo del cual los controles de resultados y bancos no abren hallazgo. Vacío o 0: solo se ignoran diferencias de menos de medio céntimo.
        </span>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Marco contable
        <select name="marco" defaultValue={marco} className={field}>
          {FRAMEWORKS.map((item) => (
            <option key={item} value={item}>
              {FRAMEWORK_LABELS[item]}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
        <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
          {state?.message ?? ""}
        </span>
      </div>
    </form>
  );
}
