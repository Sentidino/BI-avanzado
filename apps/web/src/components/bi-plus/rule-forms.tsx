"use client";

import { useActionState } from "react";

import { createRuleAction, retireRuleAction, verifyRuleAction, type FiscalActionState } from "@/app/(app)/bi-plus/fiscalidad/actions";
import { Button } from "@/components/ui/button";
import { TAX_LABELS, TAXES, TERRITORIES, TERRITORY_LABELS } from "@/lib/bi-plus-labels";
import { cn } from "@/lib/utils";

const field =
  "w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Status({ state }: { state: FiscalActionState }) {
  return (
    <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
      {state?.message ?? ""}
    </span>
  );
}

function Field({ label, hint, children, wide }: { label: string; hint?: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={cn("grid gap-1 text-[13px] font-medium", wide && "sm:col-span-2")}>
      {label}
      {children}
      {hint ? <span className="text-xs font-normal text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

/** Alta de una regla en borrador (solo Sentidiño). Un identificador repetido crea la versión siguiente. */
export function RuleForm() {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(createRuleAction, null);
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2">
      <Field label="Identificador" hint="Si ya existe, se crea la versión siguiente en borrador.">
        <input name="regla" required pattern="[a-z0-9][a-z0-9_.\-]{1,39}" className={cn(field, "h-9")} />
      </Field>
      <Field label="Impuesto">
        <select name="impuesto" className={cn(field, "h-9")}>
          {TAXES.map((tax) => (
            <option key={tax} value={tax}>
              {TAX_LABELS[tax]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Jurisdicción">
        <select name="jurisdiccion" className={cn(field, "h-9")}>
          {TERRITORIES.map((item) => (
            <option key={item} value={item}>
              {TERRITORY_LABELS[item]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Base legal">
        <input name="base_legal" maxLength={2000} className={cn(field, "h-9")} />
      </Field>
      <Field label="Fuente oficial (https)" hint="Dirección del texto oficial consultado.">
        <input name="url_oficial" type="url" maxLength={1000} className={cn(field, "h-9")} />
      </Field>
      <Field label="Artículo">
        <input name="articulo" maxLength={1000} className={cn(field, "h-9")} />
      </Field>
      <Field label="Fecha de publicación">
        <input name="fecha_publicacion" type="date" className={cn(field, "h-9")} />
      </Field>
      <Field label="En vigor desde" hint="Distinta de la publicación. Obligatoria para verificar.">
        <input name="vigente_desde" type="date" className={cn(field, "h-9")} />
      </Field>
      <Field label="En vigor hasta">
        <input name="vigente_hasta" type="date" className={cn(field, "h-9")} />
      </Field>
      <Field label="Condiciones de la entidad" wide>
        <textarea name="condiciones_entidad" rows={2} maxLength={4000} className={cn(field, "py-2")} />
      </Field>
      <Field label="Excepciones y transitorias" wide>
        <textarea name="excepciones" rows={2} maxLength={4000} className={cn(field, "py-2")} />
      </Field>
      <Field label="Evidencia que exige" wide>
        <textarea name="evidencia_requerida" rows={2} maxLength={4000} className={cn(field, "py-2")} />
      </Field>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Crear en borrador"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

/** Verificar o retirar una regla. Verificar exige el nombre del revisor profesional. */
export function RuleActions({ id, status }: { id: number; status: "draft" | "verified" | "retired" }) {
  const [verifyState, verify, verifying] = useActionState<FiscalActionState, FormData>(verifyRuleAction, null);
  const [retireState, retire, retiring] = useActionState<FiscalActionState, FormData>(retireRuleAction, null);
  if (status === "retired") return null;
  return (
    <div className="flex flex-wrap items-end gap-3">
      {status === "draft" ? (
        <form action={verify} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="id" value={id} />
          <label className="grid gap-1 text-[13px] font-medium">
            Revisor profesional
            <input name="revisor" required minLength={2} maxLength={200} className={cn(field, "h-8 w-48")} />
          </label>
          <Button type="submit" size="sm" disabled={verifying}>
            Verificar
          </Button>
          <Status state={verifyState} />
        </form>
      ) : null}
      <form action={retire} className="flex items-center gap-2">
        <input type="hidden" name="id" value={id} />
        <Button type="submit" size="sm" variant="outline" disabled={retiring}>
          Retirar
        </Button>
        <Status state={retireState} />
      </form>
    </div>
  );
}
