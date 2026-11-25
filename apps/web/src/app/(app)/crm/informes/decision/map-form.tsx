"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { ROLE_IDS, ROLES, STATES, type DealMapInput, type Role, type State } from "@/lib/crm-decision-check";

import { saveDealMapAction } from "./actions";

const box = "w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function StateSelect({ label, value, onChange }: { label: string; value: State; onChange: (value: State) => void }) {
  return (
    <label className="grid gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as State)} className={box}>
        {Object.entries(STATES).map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Lo que el comercial sabe de quién decide. Cada dato dice si está confirmado y de dónde sale. */
export function MapForm({ oportunidad, initial }: { oportunidad: number; initial: DealMapInput }) {
  const [map, setMap] = useState(initial);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; message: string; errores?: string[] } | null>(null);
  const setRole = (role: Role, patch: Partial<DealMapInput["papeles"][Role]>) => setMap((current) => ({ ...current, papeles: { ...current.papeles, [role]: { ...current.papeles[role], ...patch } } }));
  const set = (patch: Partial<DealMapInput>) => setMap((current) => ({ ...current, ...patch }));

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => setResult(await saveDealMapAction(oportunidad, map)));
      }}
      className="grid gap-5 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="grid gap-4">
        {ROLE_IDS.map((role) => (
          <fieldset key={role} className="grid gap-2 border-b pb-4 last:border-b-0 last:pb-0 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] sm:items-end">
            <legend className="mb-1 text-sm font-semibold">{ROLES[role]}</legend>
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              Persona
              <input value={map.papeles[role].persona} onChange={(event) => setRole(role, { persona: event.target.value })} maxLength={160} className={box} aria-label={`${ROLES[role]}: persona`} />
            </label>
            <StateSelect label="Estado" value={map.papeles[role].estado} onChange={(estado) => setRole(role, { estado })} />
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              Fuente
              <input value={map.papeles[role].fuente} onChange={(event) => setRole(role, { fuente: event.target.value })} maxLength={200} placeholder="Quién lo dijo o dónde consta" className={box} aria-label={`${ROLES[role]}: fuente`} />
            </label>
            <label className="grid gap-1 text-xs font-medium text-muted-foreground">
              Confirmado el
              <input type="date" value={map.papeles[role].fecha_confirmacion} onChange={(event) => setRole(role, { fecha_confirmacion: event.target.value })} className={box} aria-label={`${ROLES[role]}: fecha de confirmación`} />
            </label>
          </fieldset>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,1fr)] sm:items-end">
        <label className="grid gap-1 text-sm font-medium">
          Qué necesita el cliente
          <textarea value={map.necesidad} onChange={(event) => set({ necesidad: event.target.value })} maxLength={1000} rows={2} className={box} />
        </label>
        <StateSelect label="Estado de la necesidad" value={map.necesidad_estado} onChange={(necesidad_estado) => set({ necesidad_estado })} />
        <label className="grid gap-1 text-sm font-medium">
          Criterio de adjudicación
          <textarea value={map.criterio} onChange={(event) => set({ criterio: event.target.value })} maxLength={1000} rows={2} className={box} />
        </label>
        <StateSelect label="Estado del criterio" value={map.criterio_estado} onChange={(criterio_estado) => set({ criterio_estado })} />
        <label className="grid gap-1 text-sm font-medium">
          Próximo compromiso del cliente
          <input value={map.compromiso_cliente} onChange={(event) => set({ compromiso_cliente: event.target.value })} maxLength={500} className={box} />
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Fecha del compromiso del cliente
          <input type="date" value={map.compromiso_cliente_fecha} onChange={(event) => set({ compromiso_cliente_fecha: event.target.value })} className={box} />
        </label>
        <label className="grid gap-1 text-sm font-medium">
          Nuestro próximo compromiso
          <input value={map.compromiso_propio} onChange={(event) => set({ compromiso_propio: event.target.value })} maxLength={500} className={box} />
        </label>
        <label className="grid gap-1 text-xs font-medium text-muted-foreground">
          Fecha de nuestro compromiso
          <input type="date" value={map.compromiso_propio_fecha} onChange={(event) => set({ compromiso_propio_fecha: event.target.value })} className={box} />
        </label>
      </div>
      <div className="flex flex-wrap items-start gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Guardando…" : "Guardar mapa de decisión"}
        </Button>
        <div role="status" aria-live="polite" className="min-w-0 text-sm empty:hidden">
          {result ? (
            <div className={result.ok ? "" : "text-destructive"}>
              <p>{result.message}</p>
              {result.errores?.length ? (
                <ul className="list-disc pl-5">
                  {result.errores.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </form>
  );
}
