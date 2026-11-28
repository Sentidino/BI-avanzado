"use client";

import { useActionState } from "react";

import { saveSimSettingsAction, type SettingsActionState } from "@/app/(app)/ajustes/simulador/actions";
import { Button } from "@/components/ui/button";
import { MONTHS, SECTOR_LABELS, SECTORS, type SimSettings } from "@/lib/simulador-schema";
import { cn } from "@/lib/utils";

const field =
  "h-10 w-full rounded-md border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive";

function Error({ id, message }: { id: string; message?: string }) {
  return message ? (
    <span id={id} className="text-[13px] font-medium text-destructive">
      {message}
    </span>
  ) : null;
}

function Toggle({ name, checked, title, text }: { name: string; checked: boolean; title: string; text: string }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-0.5 size-4 accent-[var(--primary)]" />
      <span>
        <span className="font-medium">{title}</span>
        <span className="block text-[13px] text-muted-foreground">{text}</span>
      </span>
    </label>
  );
}

export function SimSettingsForm({ settings }: { settings: SimSettings }) {
  const [state, action, pending] = useActionState<SettingsActionState, FormData>(saveSimSettingsAction, null);
  const errors = state?.errores ?? {};
  return (
    <form action={action} noValidate className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="grid content-start gap-1.5 text-sm font-medium">
          Duración de un plan nuevo
          <select name="horizonte" defaultValue={settings.horizonte} aria-invalid={Boolean(errors.horizonte)} aria-describedby="err-horizonte" className={field}>
            {Array.from({ length: 36 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? "mes" : "meses"}
              </option>
            ))}
          </select>
          <Error id="err-horizonte" message={errors.horizonte} />
        </label>
        <label className="grid content-start gap-1.5 text-sm font-medium">
          Mes en que empieza
          <select name="mes_inicio" defaultValue={settings.mes_inicio ?? ""} aria-invalid={Boolean(errors.mes_inicio)} aria-describedby="ayuda-mes err-mes" className={field}>
            <option value="">Enero del año siguiente</option>
            {MONTHS.map((name, index) => (
              <option key={name} value={index + 1}>
                {name[0]!.toUpperCase() + name.slice(1)}
              </option>
            ))}
          </select>
          <span id="ayuda-mes" className="font-normal text-[13px] text-muted-foreground">
            El próximo plan empezará en {MONTHS[settings.nuevo_plan.mes_inicio - 1]} de {settings.nuevo_plan.anio}.
          </span>
          <Error id="err-mes" message={errors.mes_inicio} />
        </label>
        <label className="grid content-start gap-1.5 text-sm font-medium">
          Sector de la empresa
          <select name="sector" defaultValue={settings.sector ?? ""} aria-describedby="ayuda-sector" className={field}>
            <option value="">Sin indicar</option>
            {SECTORS.map((sector) => (
              <option key={sector} value={sector}>
                {SECTOR_LABELS[sector]}
              </option>
            ))}
          </select>
          <span id="ayuda-sector" className="font-normal text-[13px] text-muted-foreground">
            Sugiere los gastos típicos del sector al rellenar un plan.
          </span>
        </label>
        <label className="grid content-start gap-1.5 text-sm font-medium">
          Máximo de escenarios por plan
          <input name="max_escenarios" type="number" inputMode="numeric" min={1} max={50} defaultValue={settings.max_escenarios} aria-invalid={Boolean(errors.max_escenarios)} aria-describedby="err-max" className={cn(field, "tabular-nums")} />
          <Error id="err-max" message={errors.max_escenarios} />
        </label>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Toggle name="compartir_por_defecto" checked={settings.compartir_por_defecto} title="Compartir los planes nuevos por defecto" text="Si está desmarcado, cada plan es privado de quien lo crea hasta que decida compartirlo." />
        <Toggle name="ayuda_claude" checked={settings.ayuda_claude} title="Ayuda con Claude dentro del simulador" text="Explica los resultados y guía al rellenar los datos. Cuenta contra el límite diario del asistente. Claude nunca calcula las cifras." />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar ajustes"}
        </Button>
        {state ? (
          <p role={state.ok ? "status" : "alert"} className={cn("text-sm", state.ok ? "text-muted-foreground" : "font-medium text-destructive")}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
