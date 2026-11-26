import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CancelDebtEvent, DebtEventForm } from "@/components/bi-plus/debt-forms";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getTaxDebt } from "@/lib/bi-plus";
import type { TaxDebt } from "@/lib/bi-plus-schema";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Deuda tributaria y pagos" };

type Debt = TaxDebt["deudas"][number];

const link = "font-medium text-foreground underline underline-offset-4 hover:no-underline";
const PERIODS: Record<string, string> = { "1T": "1.er trimestre", "2T": "2.º trimestre", "3T": "3.er trimestre", "4T": "4.º trimestre", "0A": "Anual", "1P": "1.er pago fraccionado", "2P": "2.º pago fraccionado", "3P": "3.er pago fraccionado" };
const periodLabel = (value: string) => PERIODS[value] ?? `Mes ${Number(value)}`;
/** El estado se dice con palabras; el color solo lo acompaña. */
const STATES: Record<Debt["estado"], { label: string; tone: string }> = {
  saldada: { label: "Saldada", tone: "border-success/40 text-success" },
  pendiente: { label: "Con saldo pendiente", tone: "text-foreground" },
  exceso: { label: "Pagado de más: revisar", tone: "border-destructive/40 text-destructive" },
  sin_deuda: { label: "Sin deuda a ingresar", tone: "text-muted-foreground" },
  sin_declarado: { label: "Lo declarado es desconocido", tone: "text-muted-foreground" },
};
const KINDS = { pago: "Pago", compensacion: "Compensación", aplazamiento: "Aplazamiento", ajuste: "Ajuste" } as const;
const pill = "inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium";

async function Debts({ search }: { search: Promise<{ empresa?: string; ejercicio?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const company = Number.parseInt(params.empresa ?? "", 10);
  const year = Number.parseInt(params.ejercicio ?? "", 10);
  const loaded = await attempt(getTaxDebt(user.tenantId, Number.isInteger(company) && company >= 0 ? company : undefined, Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/fiscalidad/deuda" />;
  const { empresas, empresa, ejercicio, deudas } = loaded.data;
  if (empresa === null) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay empresas</AlertTitle>
        <AlertDescription>La deuda es de cada empresa de Odoo. Sincroniza primero.</AlertDescription>
      </Alert>
    );
  }
  const canRegister = can(user.role, "fiscal.registrar_pago");
  const today = new Date().toISOString().slice(0, 10);
  const open = deudas.filter((item) => item.declarado !== null && Number(item.declarado) > 0);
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

      <section aria-labelledby="deudas" className="grid gap-4">
        <SectionTitle id="deudas" title={`Deuda de ${empresa.nombre}, ejercicio ${ejercicio}`} lead="Lo declarado a ingresar, lo pagado y acreditado, lo compensado y lo pendiente de acreditar. Esta pantalla no afirma que una deuda esté vencida: no hay fechas límite verificadas." />
        {deudas.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay declaraciones ni eventos de deuda en este ejercicio.</p>
        ) : (
          deudas.map((debt) => {
            const state = STATES[debt.estado];
            return (
              <article key={`${debt.modelo}-${debt.periodo}`} aria-label={`Modelo ${debt.modelo}, ${periodLabel(debt.periodo)}`} className="grid gap-4 rounded-xl border bg-card p-5">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold tracking-tight">
                    Modelo {debt.modelo} · {periodLabel(debt.periodo)}
                  </h3>
                  <span className={cn(pill, state.tone)}>{state.label}</span>
                </header>
                {debt.declarado === null ? (
                  <p className="text-sm text-muted-foreground">{debt.motivo}</p>
                ) : (
                  <dl className="grid gap-1.5 text-sm sm:max-w-md">
                    {(
                      [
                        ["Declarado a ingresar", debt.declarado],
                        ["Pagado y acreditado", debt.pagado],
                        ["Compensado", debt.compensado],
                        ["Ajustes", debt.ajustes],
                      ] as const
                    ).map(([label, value]) => (
                      <div key={label} className="flex items-baseline justify-between gap-3 border-b border-dashed pb-1.5">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="tabular-nums">{formatEurosExact(value)}</dd>
                      </div>
                    ))}
                    <div className="flex items-baseline justify-between gap-3 font-semibold">
                      <dt>Saldo pendiente</dt>
                      <dd className="tabular-nums">{debt.saldo === null ? "—" : formatEurosExact(debt.saldo)}</dd>
                    </div>
                  </dl>
                )}
                {Number(debt.pendiente_de_acreditar) > 0 ? (
                  <p className="text-sm">
                    <span className="font-medium">Pendiente de acreditar: {formatEurosExact(debt.pendiente_de_acreditar)}.</span> Hay una orden o un justificante, pero el cargo efectivo no consta: no reduce la deuda.
                  </p>
                ) : null}
                {debt.aplazamiento ? (
                  <p className="text-sm">
                    Aplazada {formatEurosExact(debt.aplazamiento.importe)} hasta el {formatDate(debt.aplazamiento.vence_nuevo)}. Un aplazamiento cambia el calendario; no extingue la deuda.
                  </p>
                ) : null}
                <div>
                  <h4 className="text-[13px] font-semibold">Eventos</h4>
                  {debt.eventos.length === 0 ? (
                    <p className="mt-1.5 text-[13px] text-muted-foreground">Ningún pago, compensación ni aplazamiento registrado.</p>
                  ) : (
                    <ol className="mt-1.5 grid gap-2">
                      {debt.eventos.map((item) => (
                        <li key={item.id} className="grid gap-2 rounded-lg border px-3 py-2 text-[13px] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                          <div>
                            <span className="font-medium">
                              {KINDS[item.tipo]} de <span className="tabular-nums">{formatEurosExact(item.importe)}</span>
                            </span>{" "}
                            <span className={cn(pill, item.anulado ? "border-destructive/40 text-destructive" : item.estado === "pendiente" ? "" : "text-muted-foreground")}>{item.anulado ? "Anulado" : item.estado === "pendiente" ? "Pendiente de acreditar" : "Acreditado"}</span>
                            <span className="block text-muted-foreground">
                              {formatDate(item.fecha)} · Ref. {item.referencia}
                              {item.apunte_banco_id ? ` · apunte del extracto ${item.apunte_banco_id}` : ""}. {item.evidencia} {item.registrado_por ? `Registrado por ${item.registrado_por}.` : ""}
                              {item.anulado && item.motivo_anulacion ? ` Anulado: ${item.motivo_anulacion}` : ""}
                            </span>
                          </div>
                          {canRegister && !item.anulado ? <CancelDebtEvent id={item.id} /> : null}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </article>
            );
          })
        )}
      </section>

      {canRegister && open.length > 0 ? (
        <section aria-labelledby="registrar" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6">
          <SectionTitle id="registrar" title="Registrar un evento de la deuda" lead="Cada evento lleva su referencia y su evidencia. No se borran: se anulan, y queda quién y por qué." />
          <DebtEventForm empresa={empresa.id} ejercicio={ejercicio} today={today} periodos={open.map((item) => ({ value: `${item.modelo}|${item.periodo}`, label: `Modelo ${item.modelo}, ${periodLabel(item.periodo)}` }))} />
        </section>
      ) : canRegister ? (
        <p className="text-[13px] text-muted-foreground">Para registrar un pago hace falta una declaración con un importe a ingresar positivo y la casilla indicada en Declaraciones presentadas.</p>
      ) : (
        <p className="text-[13px] text-muted-foreground">Los eventos los registra la administración del cliente o su asesoría.</p>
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
      <PageHeader title="Deuda tributaria y pagos" lead="Lo que cada declaración dice a ingresar y lo que se ha pagado, compensado o aplazado, con la evidencia de cada evento." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Debts search={searchParams} />
      </Suspense>
    </div>
  );
}
