"use client";

import { Plus, Trash2 } from "lucide-react";
import { useActionState, useState } from "react";

import { cancelDeclarationAction, createDeclarationAction, saveBoxMapAction, type FiscalActionState } from "@/app/(app)/bi-plus/fiscalidad/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const field = "h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const PERIODS: [string, string][] = [
  ["1T", "Primer trimestre"],
  ["2T", "Segundo trimestre"],
  ["3T", "Tercer trimestre"],
  ["4T", "Cuarto trimestre"],
  ["0A", "Anual"],
  ["1P", "Primer pago fraccionado"],
  ["2P", "Segundo pago fraccionado"],
  ["3P", "Tercer pago fraccionado"],
  ...Array.from({ length: 12 }, (_, i): [string, string] => [String(i + 1).padStart(2, "0"), `Mes ${i + 1}`]),
];

function Status({ state }: { state: FiscalActionState }) {
  return (
    <span role="status" className={cn("text-[13px]", state?.ok === false ? "text-destructive" : "text-muted-foreground")}>
      {state?.message ?? ""}
    </span>
  );
}

/** Carga manual de una declaración presentada, con tantas casillas como haga falta. */
export function DeclarationForm({ empresa, ejercicio, modelos, today }: { empresa: number; ejercicio: number; modelos: string[]; today: string }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(createDeclarationAction, null);
  const [kind, setKind] = useState("original");
  const [rows, setRows] = useState([0, 1]);
  const [next, setNext] = useState(2);
  return (
    <form action={action} aria-label="Cargar una declaración" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <input type="hidden" name="empresa" value={empresa} />
      <input type="hidden" name="ejercicio" value={ejercicio} />
      <label className="grid gap-1 text-[13px] font-medium">
        Modelo
        <select name="modelo" required defaultValue="303" className={field}>
          {modelos.map((model) => (
            <option key={model} value={model}>
              Modelo {model}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Periodo
        <select name="periodo" required defaultValue="1T" className={field}>
          {PERIODS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Tipo
        <select name="tipo" value={kind} onChange={(event) => setKind(event.target.value)} className={field}>
          <option value="original">Original</option>
          <option value="sustitutiva">Sustitutiva</option>
          <option value="complementaria">Complementaria</option>
        </select>
      </label>
      {kind === "complementaria" ? (
        <label className="grid gap-1 text-[13px] font-medium sm:col-span-2 lg:col-span-3">
          Qué importes trae
          <select name="alcance" defaultValue="completa" className={field}>
            <option value="completa">Todos los datos del periodo (sustituye a los anteriores)</option>
            <option value="incremental">Solo la diferencia (se suma a la declaración anterior, casilla a casilla)</option>
          </select>
          <span className="text-xs font-normal text-muted-foreground">Depende del modelo y del formulario: mira cómo presentaste esta complementaria. Nunca se suma el original a una declaración que ya trae todos los datos.</span>
        </label>
      ) : null}
      <label className="grid gap-1 text-[13px] font-medium">
        Fecha de presentación
        <input name="fecha_presentacion" type="date" required max={today} className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Justificante (opcional)
        <input name="justificante" maxLength={40} className={field} />
      </label>
      <label className="grid gap-1 text-[13px] font-medium">
        Versión del formulario (opcional)
        <input name="version_formulario" maxLength={40} className={field} />
      </label>
      <fieldset className="grid gap-2 sm:col-span-2 lg:col-span-3">
        <legend className="mb-1 text-[13px] font-medium">Casillas</legend>
        {rows.map((row) => (
          <div key={row} className="grid grid-cols-[7rem_minmax(0,1fr)_auto] items-end gap-2 sm:max-w-xl">
            <label className="grid gap-1 text-xs font-medium">
              Casilla
              <input name="casilla" maxLength={12} placeholder="07" className={field} />
            </label>
            <label className="grid gap-1 text-xs font-medium">
              Importe
              <input name="importe" inputMode="decimal" placeholder="1.000,00" className={cn(field, "text-right tabular-nums")} />
            </label>
            <Button type="button" size="sm" variant="outline" aria-label="Quitar esta casilla" disabled={rows.length === 1} onClick={() => setRows((all) => all.filter((item) => item !== row))}>
              <Trash2 aria-hidden className="size-3.5" />
            </Button>
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setRows((all) => [...all, next]);
              setNext((value) => value + 1);
            }}
          >
            <Plus aria-hidden className="size-3.5" />
            Añadir casilla
          </Button>
        </div>
        <span className="text-xs text-muted-foreground">El número de casilla es el del formulario que presentaste. Importes en euros con coma decimal; un importe a devolver o a compensar va en negativo.</span>
      </fieldset>
      <label className="grid gap-1 text-[13px] font-medium sm:col-span-2 lg:col-span-3">
        Notas (opcional)
        <textarea name="notas" maxLength={2000} rows={2} className={cn(field, "h-auto py-2")} />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar declaración"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}

export function CancelDeclaration({ id }: { id: number }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(cancelDeclarationAction, null);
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

/** Qué casillas de un modelo (y qué cuentas del libro, en retenciones) se concilian. Las indica el cliente. */
export function BoxMapForm({ modelo, concepto, etiqueta, casillas, cuentas, vigenteDesde, necesitaCuentas }: { modelo: string; concepto: string; etiqueta: string; casillas: string[]; cuentas: string[] | null; vigenteDesde: string | null; necesitaCuentas: boolean }) {
  const [state, action, pending] = useActionState<FiscalActionState, FormData>(saveBoxMapAction, null);
  return (
    <form action={action} aria-label={`Correspondencia del modelo ${modelo}: ${etiqueta}`} className="grid gap-3 sm:max-w-xl">
      <input type="hidden" name="modelo" value={modelo} />
      <input type="hidden" name="concepto" value={concepto} />
      <label className="grid gap-1 text-[13px] font-medium">
        Casillas del modelo {modelo} ({etiqueta})
        <input name="casillas" required defaultValue={casillas.join(", ")} placeholder="Separadas por comas" className={field} />
        <span className="text-xs font-normal text-muted-foreground">Son las del formulario que presentas; la aplicación no las conoce de antemano y no las supone.</span>
      </label>
      {necesitaCuentas ? (
        <label className="grid gap-1 text-[13px] font-medium">
          Cuentas del libro
          <input name="cuentas" required defaultValue={(cuentas ?? []).join(", ")} placeholder="Por ejemplo: 4751" className={field} />
          <span className="text-xs font-normal text-muted-foreground">Prefijos del plan de cuentas donde se contabilizan estas retenciones. Se cuenta el haber de esas cuentas en el periodo.</span>
        </label>
      ) : null}
      <label className="grid gap-1 text-[13px] font-medium">
        Vigente desde
        <input name="vigente_desde" type="date" required defaultValue={vigenteDesde ?? ""} className={field} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar correspondencia"}
        </Button>
        <Status state={state} />
      </div>
    </form>
  );
}
