"use client";

import { useActionState } from "react";

import { addVersionAction, cloneScenarioAction, createBaseAction, createScenarioAction, type ScenarioActionState } from "@/app/(app)/bi-plus/escenarios/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function Status({ state }: { state: ScenarioActionState }) {
  return (
    <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
      {state?.message ?? ""}
    </span>
  );
}

/** Congela la base real de una empresa. Sin fecha, se usa el último mes cerrado. */
export function BaseForm({ empresas }: { empresas: { id: number; nombre: string }[] }) {
  const [state, action, pending] = useActionState<ScenarioActionState, FormData>(createBaseAction, null);
  return (
    <form action={action} aria-label="Congelar una base real" className="grid gap-4 sm:grid-cols-3">
      <label className="grid gap-1 text-[13px] font-medium">
        Empresa
        <select name="empresa" required className={field}>
          {empresas.map((item) => (
            <option key={item.id} value={item.id}>
              {item.nombre}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Nombre de la base
        <input name="nombre" required minLength={3} maxLength={120} placeholder="Cierre de octubre" className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Fecha de corte
        <input name="corte" type="date" className={field} />
        <span className="text-xs font-normal text-muted-foreground">Último día de un mes. Vacía: el último mes cerrado.</span>
      </label>
      <div className="flex items-center gap-3 sm:col-span-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Congelando…" : "Congelar base"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

const ASSUMPTIONS = [
  { name: "crecimiento_ventas_pct", label: "Crecimiento mensual de las ventas (%)", placeholder: "0", help: "Sobre la media de los tres últimos meses de la base." },
  { name: "margen_bruto_pct", label: "Margen bruto (%)", placeholder: "Histórico", help: "Vacío: el margen de los tres últimos meses de la base." },
  { name: "personal_variacion_pct", label: "Variación del gasto de personal (%)", placeholder: "0", help: "" },
  { name: "otros_gastos_variacion_pct", label: "Variación de otros gastos (%)", placeholder: "0", help: "" },
  { name: "dias_cobro", label: "Días de cobro", placeholder: "Los de la apertura", help: "Vacío: los que implica el saldo de clientes de la apertura." },
  { name: "dias_pago", label: "Días de pago", placeholder: "Los de la apertura", help: "Vacío: los que implica el saldo de proveedores de la apertura." },
  { name: "tipo_impuesto_pct", label: "Tipo de impuesto sobre el BAI positivo (%)", placeholder: "0", help: "Un supuesto tuyo, no una estimación fiscal. Con 0 no hay impuesto." },
] as const;

/** Campos de supuestos, con los valores actuales cuando se revisa un escenario. */
function AssumptionFields({ defaults = {} }: { defaults?: Record<string, string | number | undefined> }) {
  return (
    <>
      <label className="grid gap-1 text-[13px] font-medium">
        Horizonte (meses)
        <input name="horizonte" type="number" min={1} max={36} defaultValue={defaults.horizonte ?? 12} className={cn(field, "text-right tabular-nums")} />
        <span className="text-xs font-normal text-muted-foreground">De 1 a 36 meses.</span>
      </label>
      {ASSUMPTIONS.map((item) => (
        <label key={item.name} className="grid gap-1 text-[13px] font-medium">
          {item.label}
          <input name={item.name} inputMode="decimal" placeholder={item.placeholder} defaultValue={defaults[item.name] ?? ""} className={cn(field, "text-right tabular-nums")} />
          {item.help ? <span className="text-xs font-normal text-muted-foreground">{item.help}</span> : null}
        </label>
      ))}
    </>
  );
}

/** Crea un escenario sobre una base: los supuestos vacíos toman el valor histórico. */
export function ScenarioForm({ bases }: { bases: { id: number; nombre: string; corte: string }[] }) {
  const [state, action, pending] = useActionState<ScenarioActionState, FormData>(createScenarioAction, null);
  return (
    <form action={action} aria-label="Crear un escenario" className="grid gap-4 sm:grid-cols-2">
      <label className="grid gap-1 text-[13px] font-medium">
        Base
        <select name="base_id" required className={field}>
          {bases.map((item) => (
            <option key={item.id} value={item.id}>
              {item.nombre} (corte {item.corte})
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Nombre del escenario
        <input name="nombre" required minLength={3} maxLength={120} placeholder="Subida de precios" className={field} />
      </label>
      <AssumptionFields />
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Calculando…" : "Calcular escenario"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

/** Revisión de un escenario: otros supuestos y el motivo. Crea una versión nueva; la anterior no cambia. */
export function RevisionForm({ id, defaults }: { id: number; defaults: Record<string, string | number | undefined> }) {
  const [state, action, pending] = useActionState<ScenarioActionState, FormData>(addVersionAction, null);
  return (
    <form action={action} aria-label="Revisar los supuestos" className="grid gap-4 sm:grid-cols-2">
      <input type="hidden" name="id" value={id} />
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2">
        Motivo de la revisión
        <input name="motivo" required minLength={3} maxLength={500} placeholder="Qué quieres probar con estos supuestos" className={field} />
      </label>
      <AssumptionFields defaults={defaults} />
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? "Calculando…" : "Calcular revisión"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

/** Copia el escenario (con los supuestos de la versión que se está viendo) sobre la misma base. */
export function CloneForm({ id, version }: { id: number; version: number }) {
  const [state, action, pending] = useActionState<ScenarioActionState, FormData>(cloneScenarioAction, null);
  return (
    <form action={action} aria-label="Copiar el escenario" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="version" value={version} />
      <label className="grid gap-1 text-[13px] font-medium">
        Nombre de la copia
        <input name="nombre" required minLength={3} maxLength={120} className={cn(field, "w-64")} />
      </label>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? "Copiando…" : "Copiar"}
      </Button>
      <Status state={state} />
    </form>
  );
}
