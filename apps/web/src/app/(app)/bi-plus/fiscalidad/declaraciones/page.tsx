import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { BoxMapForm, CancelDeclaration, DeclarationForm } from "@/components/bi-plus/declaration-forms";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getBoxMaps, getDeclarations } from "@/lib/bi-plus";
import type { TaxDeclaration } from "@/lib/bi-plus-schema";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Declaraciones presentadas" };

const link = "font-medium text-foreground underline underline-offset-4 hover:no-underline";
const KINDS: Record<TaxDeclaration["tipo"], string> = { original: "Original", sustitutiva: "Sustitutiva", complementaria: "Complementaria" };
const PERIODS: Record<string, string> = { "1T": "1.er trimestre", "2T": "2.º trimestre", "3T": "3.er trimestre", "4T": "4.º trimestre", "0A": "Anual", "1P": "1.er pago fraccionado", "2P": "2.º pago fraccionado", "3P": "3.er pago fraccionado" };
const periodLabel = (value: string) => PERIODS[value] ?? `Mes ${Number(value)}`;
const pill = "inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium";

async function Declarations({ search }: { search: Promise<{ empresa?: string; ejercicio?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const company = Number.parseInt(params.empresa ?? "", 10);
  const year = Number.parseInt(params.ejercicio ?? "", 10);
  const loaded = await attempt(getDeclarations(user.tenantId, Number.isInteger(company) && company >= 0 ? company : undefined, Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/fiscalidad/declaraciones" />;
  const { empresas, empresa, ejercicio, modelos, periodos } = loaded.data;
  if (empresa === null) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay empresas</AlertTitle>
        <AlertDescription>Las declaraciones son de cada empresa de Odoo. Sincroniza primero.</AlertDescription>
      </Alert>
    );
  }
  const canLoad = can(user.role, "fiscal.cargar_declaracion");
  const canConfigure = can(user.role, "fiscal.configurar");
  const maps = await attempt(getBoxMaps(user.tenantId));
  const mapList = maps.ok ? maps.data.mapas : [];
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-[13px] font-medium">
          Empresa
          <select name="empresa" defaultValue={empresa.id} className="h-9 rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
            {empresas.map((option) => (
              <option key={option.id} value={option.id}>
                {option.nombre}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-[13px] font-medium">
          Ejercicio
          <input name="ejercicio" type="number" min={2000} max={2100} defaultValue={ejercicio} className="h-9 w-24 rounded-md border border-input bg-card px-2.5 text-right text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
        <button type="submit" className="h-9 cursor-pointer rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
          Ver
        </button>
      </form>

      <section aria-labelledby="periodos" className="grid gap-4">
        <SectionTitle id="periodos" title={`Declaraciones de ${empresa.nombre}, ejercicio ${ejercicio}`} lead="Para cada periodo, la versión que vale hoy y todas las anteriores. Sin ninguna cargada, lo declarado es desconocido: no se supone cero." />
        {periodos.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay ninguna declaración cargada para este ejercicio.</p>
        ) : (
          periodos.map((period) => (
            <article key={`${period.modelo}-${period.periodo}`} aria-label={`Modelo ${period.modelo}, ${periodLabel(period.periodo)}`} className="grid gap-4 rounded-xl border bg-card p-5">
              <header className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold tracking-tight">
                  Modelo {period.modelo} · {periodLabel(period.periodo)}
                </h3>
                {period.vigente ? (
                  <span className="text-[13px] text-muted-foreground">
                    Vale: {KINDS[period.vigente.tipo].toLowerCase()} presentada el {formatDate(period.vigente.fecha_presentacion)}
                    {period.vigente.justificante ? `, justificante ${period.vigente.justificante}` : ""}
                  </span>
                ) : (
                  <span className="text-[13px] font-medium">Sin versión vigente: todas están anuladas</span>
                )}
              </header>
              {period.vigente ? (
                <>
                  <dl className="grid gap-1.5 text-sm sm:max-w-md">
                    {period.vigente.casillas.map((box) => (
                      <div key={box.casilla} className="flex items-baseline justify-between gap-3 border-b border-dashed pb-1.5 last:border-0">
                        <dt className="text-muted-foreground">Casilla {box.casilla}</dt>
                        <dd className="font-semibold tabular-nums">{formatEurosExact(box.importe)}</dd>
                      </div>
                    ))}
                  </dl>
                  {period.vigente.composicion.length > 1 ? <p className="text-[13px] text-muted-foreground">Suma la declaración base y {period.vigente.composicion.length - 1} complementaria(s) incremental(es).</p> : null}
                </>
              ) : null}
              <div>
                <h4 className="text-[13px] font-semibold">Historial</h4>
                <ol className="mt-1.5 grid gap-2">
                  {period.historial.map((item) => (
                    <li key={item.id} className="grid gap-2 rounded-lg border px-3 py-2 text-[13px] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                      <div>
                        <span className="font-medium">
                          {KINDS[item.tipo]}
                          {item.alcance === "incremental" ? " (solo la diferencia)" : ""}
                        </span>{" "}
                        <span className={cn(pill, item.anulada ? "border-destructive/40 text-destructive" : "text-muted-foreground")}>{item.anulada ? "Anulada" : "Registrada"}</span>
                        <span className="block text-muted-foreground">
                          Presentada el {formatDate(item.fecha_presentacion)}, {item.casillas.length} casilla(s), cargada {item.origen === "manual" ? "a mano" : "desde documento"}
                          {item.cargada_por ? ` por ${item.cargada_por}` : ""}.
                          {item.anulada && item.motivo_anulacion ? ` Anulada: ${item.motivo_anulacion}` : ""}
                        </span>
                      </div>
                      {canLoad && !item.anulada ? <CancelDeclaration id={item.id} /> : null}
                    </li>
                  ))}
                </ol>
              </div>
            </article>
          ))
        )}
      </section>

      <section aria-labelledby="correspondencia" className="grid gap-4">
        <SectionTitle id="correspondencia" title="Qué se concilia con el libro" lead="Para comparar el libro con una declaración hay que saber qué casillas del modelo (y, en retenciones, qué cuentas del libro) corresponden. Dependen del formulario y de tu plan de cuentas: las indicas tú, con fecha de inicio." />
        {mapList.map((item) => {
          const current = item.historial[0];
          return (
            <article key={`${item.modelo}-${item.concepto}`} aria-label={`Correspondencia del modelo ${item.modelo}: ${item.etiqueta}`} className="grid gap-3 rounded-xl border bg-card p-5">
              <h3 className="text-base font-semibold tracking-tight">{item.descripcion}</h3>
              {current ? (
                <p className="text-sm">
                  Casillas <span className="font-medium">{current.casillas.join(", ")}</span>
                  {current.cuentas ? (
                    <>
                      {" "}
                      y cuentas <span className="font-medium">{current.cuentas.join(", ")}</span>
                    </>
                  ) : null}
                  , desde el {formatDate(current.vigente_desde)}.
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Todavía no se han indicado: el control correspondiente queda sin probar.</p>
              )}
              {canConfigure ? <BoxMapForm modelo={item.modelo} concepto={item.concepto} etiqueta={item.etiqueta} casillas={current?.casillas ?? []} cuentas={current?.cuentas ?? null} vigenteDesde={current?.vigente_desde ?? null} necesitaCuentas={item.necesita_cuentas} /> : null}
            </article>
          );
        })}
        {canConfigure ? null : <p className="text-[13px] text-muted-foreground">Las indica la administración del cliente o su asesoría.</p>}
      </section>

      {canLoad ? (
        <section aria-labelledby="cargar" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6">
          <SectionTitle id="cargar" title="Cargar una declaración" lead="Copia los importes de la declaración presentada. Se guardan tal cual; nada se calcula ni se envía a la Agencia Tributaria." />
          <DeclarationForm empresa={empresa.id} ejercicio={ejercicio} modelos={modelos} today={today} />
        </section>
      ) : (
        <p className="text-[13px] text-muted-foreground">Las declaraciones las carga la administración del cliente o su asesoría.</p>
      )}
      <p className="text-sm">
        <Link href={`/bi-plus/fiscalidad?empresa=${empresa.id}`} className={link}>
          Volver a Fiscalidad
        </Link>
      </p>
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ empresa?: string; ejercicio?: string }> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Declaraciones presentadas" lead="Los modelos que la empresa ha presentado, con sus casillas. Son el dato externo con el que los controles fiscales concilian la contabilidad." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Declarations search={searchParams} />
      </Suspense>
    </div>
  );
}
