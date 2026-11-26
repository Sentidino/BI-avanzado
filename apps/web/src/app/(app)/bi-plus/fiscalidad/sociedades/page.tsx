import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AdjustmentForm, CancelAdjustment } from "@/components/bi-plus/adjustment-forms";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getCorporateBridge } from "@/lib/bi-plus";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Impuesto sobre sociedades" };

const link = "font-medium text-foreground underline underline-offset-4 hover:no-underline";
const exact = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 6 });

function Step({ label, value, note, strong }: { label: string; value: string | null; note?: string; strong?: boolean }) {
  return (
    <div className={cn("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-dashed py-2.5 last:border-0", strong && "font-semibold")}>
      <dt className={strong ? "" : "text-muted-foreground"}>
        {label}
        {note ? <span className="block max-w-[60ch] text-xs font-normal text-muted-foreground">{note}</span> : null}
      </dt>
      <dd className="tabular-nums">{value === null ? <span className="font-medium text-muted-foreground">No evaluable</span> : formatEurosExact(value)}</dd>
    </div>
  );
}

async function Bridge({ search }: { search: Promise<{ empresa?: string; ejercicio?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const company = Number.parseInt(params.empresa ?? "", 10);
  const year = Number.parseInt(params.ejercicio ?? "", 10);
  const loaded = await attempt(getCorporateBridge(user.tenantId, Number.isInteger(company) && company >= 0 ? company : undefined, Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : undefined));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/fiscalidad/sociedades" />;
  const { empresas, empresa, ejercicio, puente, motivo, historial } = loaded.data;
  if (empresa === null) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay empresas</AlertTitle>
        <AlertDescription>{motivo}</AlertDescription>
      </Alert>
    );
  }
  const canRegister = can(user.role, "fiscal.registrar_ajuste");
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

      <section aria-labelledby="puente" className="grid gap-4">
        <SectionTitle id="puente" title={`Del resultado contable a lo que se ingresa: ${empresa.nombre}, ${ejercicio}`} lead="Cada paso sale del libro o de un ajuste con soporte. Lo que no se ha registrado no se supone, y sin un tipo verificado la cuota no se calcula." />
        {puente === null ? (
          <Alert>
            <AlertTitle>No hay puente que mostrar</AlertTitle>
            <AlertDescription>{motivo}</AlertDescription>
          </Alert>
        ) : (
          <>
            <dl aria-label="Puente fiscal" className="max-w-2xl rounded-xl border bg-card px-5 py-2 text-sm">
              <Step label="Resultado contable antes de impuestos" value={puente.resultado_contable} note={`Del libro, del ${formatDate(puente.periodo.desde)} al ${formatDate(puente.periodo.hasta)}.`} />
              {puente.ajustes.map((item) => (
                <Step key={item.id} label={`${Number(item.importe) >= 0 ? "+" : "−"} ${item.concepto}`} value={item.importe} note={`Soporte: ${item.soporte}`} />
              ))}
              <Step label="Base imponible reconstruida" value={puente.base_imponible} strong />
              <Step
                label={puente.tipo.valor === null ? "Tipo de gravamen" : `Cuota al ${exact.format(Number(puente.tipo.valor))} %`}
                value={puente.cuota}
                note={puente.tipo.valor === null ? (puente.tipo.motivo ?? undefined) : puente.tipo.origen === "cliente" ? "Valor indicado por este cliente." : "Valor del catálogo común verificado."}
              />
              {puente.pagos_a_cuenta.map((item) => (
                <Step key={item.id} label={`− ${item.concepto}`} value={item.importe} note={`Soporte: ${item.soporte}`} />
              ))}
              <Step label="Importe a ingresar simulado" value={puente.a_ingresar} strong />
            </dl>
            <p className="text-[13px] text-muted-foreground">
              Impuesto sobre beneficios contabilizado en el ejercicio: {formatEurosExact(puente.impuesto_contabilizado)}. {puente.notas.join(" ")}
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="ajustes" className="grid gap-4">
        <SectionTitle id="ajustes" title="Ajustes y pagos a cuenta" lead="Cada uno lleva su soporte. No se borran: se anulan, y queda quién y por qué." />
        {historial.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay ningún ajuste ni pago a cuenta registrado para este ejercicio.</p>
        ) : (
          <ul className="grid gap-2">
            {historial.map((item) => (
              <li key={item.id} className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div>
                  <span className="font-medium">{item.concepto}</span>: <span className="tabular-nums">{exact.format(Number(item.importe))} €</span> ({item.tipo === "ajuste_base" ? "ajuste a la base" : "pago a cuenta"}){" "}
                  <span className={cn("inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium", item.anulado ? "border-destructive/40 text-destructive" : "text-muted-foreground")}>{item.anulado ? "Anulado" : "Vigente"}</span>
                  <span className="block text-[13px] text-muted-foreground">
                    Soporte: {item.soporte} {item.creado_por ? `Registrado por ${item.creado_por}.` : ""}
                    {item.anulado && item.motivo_anulacion ? ` Anulado: ${item.motivo_anulacion}` : ""}
                  </span>
                </div>
                {canRegister && !item.anulado ? <CancelAdjustment id={item.id} /> : null}
              </li>
            ))}
          </ul>
        )}
        {canRegister ? (
          <div className="rounded-xl border bg-card p-5 sm:p-6">
            <h3 className="text-base font-semibold tracking-tight">Registrar un ajuste o un pago a cuenta</h3>
            <p className="mt-1 mb-4 max-w-[70ch] text-sm text-muted-foreground">Por ejemplo, una sanción no deducible (ajuste positivo) o los pagos fraccionados y las retenciones soportadas (pagos a cuenta).</p>
            <AdjustmentForm empresa={empresa.id} ejercicio={ejercicio} />
          </div>
        ) : (
          <p className="text-[13px] text-muted-foreground">Los registra la administración del cliente o su asesoría.</p>
        )}
      </section>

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
      <PageHeader title="Impuesto sobre sociedades" lead="El puente del resultado contable a la base imponible y al importe a ingresar, con ajustes y pagos a cuenta con soporte. Es una simulación estatal: no presenta la declaración." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Bridge search={searchParams} />
      </Suspense>
    </div>
  );
}
