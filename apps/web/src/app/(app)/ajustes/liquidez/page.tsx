import type { Metadata } from "next";
import { Suspense } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getLiquidity, liquidityCompany, type LiquidityItem } from "@/lib/liquidity";
import { LIQUIDITY_LABELS } from "@/lib/liquidity-forms";
import { todayInMadrid } from "@/lib/periods";
import { requireRole } from "@/lib/session";
import { cn } from "@/lib/utils";

import { AddForm, RetireButton } from "./form";

export const metadata: Metadata = { title: "Liquidez" };

const STATE_LABELS: Record<LiquidityItem["estado"], string> = {
  vigente: "Vigente",
  futuro: "Aún no ha empezado",
  vencido: "Vencido",
  sustituido: "Sustituida por una posterior",
  retirado: "Retirado",
};

function Tile({ label, value, note }: { label: string; value: string | null; note: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1 tabular-nums", value === null ? "text-base font-medium text-muted-foreground" : "text-2xl font-semibold tracking-[-0.01em]")}>{value ?? "Sin registrar"}</dd>
      <dd className="mt-1 text-[13px] text-muted-foreground">{note}</dd>
    </div>
  );
}

function validity(item: LiquidityItem): string {
  return item.vigente_hasta ? `Del ${formatDate(item.vigente_desde)} al ${formatDate(item.vigente_hasta)}` : `Desde el ${formatDate(item.vigente_desde)}`;
}

async function Liquidity() {
  const user = await requireRole("cliente_admin");
  const loaded = await attempt(liquidityCompany(user.tenantId));
  if (!loaded.ok) return <Alert variant="destructive"><AlertTitle>No se han podido leer las empresas</AlertTitle><AlertDescription>{loaded.error}</AlertDescription></Alert>; // prettier-ignore
  const company = loaded.data;
  if (!company.ok) {
    return (
      <Alert>
        <AlertTitle>{company.motivo === "elige_empresa" ? "Elige una empresa" : "Todavía no hay datos de Odoo"}</AlertTitle>
        <AlertDescription>
          {company.motivo === "elige_empresa"
            ? "Una reserva, una línea de crédito o una caja restringida es siempre de una empresa. Elige una en el selector de la cabecera: con «Todas las empresas» no hay a quién atribuirlas."
            : "Cuando termine la primera sincronización con Odoo podrás registrar aquí la reserva y las líneas de crédito de cada empresa."}
        </AlertDescription>
      </Alert>
    );
  }
  const data = await attempt(getLiquidity(user.tenantId, company.id));
  if (!data.ok) return <Alert variant="destructive"><AlertTitle>No se han podido leer los datos de liquidez</AlertTitle><AlertDescription>{data.error}</AlertDescription></Alert>; // prettier-ignore
  const { resumen, datos } = data.data;
  const th = "px-4 py-2 text-left font-medium whitespace-nowrap";
  const td = "px-4 py-2 align-top";
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      {company.varias ? (
        <p className="text-sm text-muted-foreground">
          Estás viendo los datos de <strong className="font-medium text-foreground">{company.nombre}</strong>. Para otra empresa, cámbiala en el selector de la cabecera.
        </p>
      ) : null}
      <dl aria-label="Liquidez vigente hoy" className="grid gap-3 sm:grid-cols-3">
        <Tile label="Reserva operativa" value={resumen.reserva === null ? null : formatEurosExact(resumen.reserva)} note="La caja mínima que quieres conservar." />
        <Tile
          label="Líneas de crédito disponibles"
          value={resumen.lineas_disponible === null ? null : formatEurosExact(resumen.lineas_disponible)}
          note={resumen.lineas === 0 ? "Sin líneas vigentes: los análisis darán la caja antes de financiación." : `${resumen.lineas} ${resumen.lineas === 1 ? "línea vigente" : "líneas vigentes"}; cuentan las comprometidas, por su límite menos lo dispuesto.`}
        />
        <Tile label="Caja restringida" value={formatEurosExact(resumen.restringida)} note="Saldo de bancos que no se puede usar: se resta de la caja utilizable." />
      </dl>

      <section aria-labelledby="alta" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="alta" className="text-base font-semibold tracking-tight">
          Registrar un dato
        </h2>
        <p className="mt-1 mb-4 max-w-[72ch] text-sm text-muted-foreground">Cada dato vale desde una fecha: los análisis usan lo que estaba vigente en cada momento. Para cambiar un importe, registra el nuevo con su fecha y retira el anterior.</p>
        <AddForm companyId={company.id} today={todayInMadrid()} />
      </section>

      <section aria-labelledby="datos" className="grid gap-3">
        <h2 id="datos" className="text-base font-semibold tracking-tight">
          Datos registrados
        </h2>
        {datos.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay ninguno. Sin reserva ni líneas, los análisis de tesorería enseñan la caja prevista y dejan pendiente el colchón sobre la reserva.</p>
        ) : (
          <div className="relative overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-max border-collapse text-sm">
              <caption className="sr-only">Reserva, líneas de crédito y caja restringida registradas, con su vigencia y su estado</caption>
              <thead className="text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className={th}>Dato</th>
                  <th scope="col" className={cn(th, "text-right")}>Importe</th>
                  <th scope="col" className={cn(th, "text-right")}>Disponible</th>
                  <th scope="col" className={th}>Vigencia</th>
                  <th scope="col" className={th}>Estado</th>
                  <th scope="col" className={cn(th, "text-right")}>
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {datos.map((item) => (
                  <tr key={item.id} className={cn("border-b last:border-b-0", item.estado !== "vigente" && "text-muted-foreground")}>
                    <th scope="row" className={cn(td, "text-left font-medium")}>
                      {item.nombre}
                      <span className="block text-[13px] font-normal text-muted-foreground">
                        {LIQUIDITY_LABELS[item.tipo]}
                        {item.tipo === "linea" && item.elegible === false ? " · no comprometida: no cuenta" : ""}
                        {item.nota ? ` · ${item.nota}` : ""}
                      </span>
                    </th>
                    <td className={cn(td, "text-right tabular-nums whitespace-nowrap")}>
                      {formatEurosExact(item.importe)}
                      {item.tipo === "linea" && item.dispuesto !== null ? <span className="block text-[13px] text-muted-foreground">{formatEurosExact(item.dispuesto)} dispuestos</span> : null}
                    </td>
                    <td className={cn(td, "text-right tabular-nums whitespace-nowrap")}>{item.disponible === null ? "—" : formatEurosExact(item.disponible)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{validity(item)}</td>
                    <td className={cn(td, "whitespace-nowrap")}>{STATE_LABELS[item.estado]}</td>
                    <td className={cn(td, "text-right")}>{item.estado === "retirado" ? null : <RetireButton id={item.id} name={item.nombre} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Liquidez</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">Lo que Odoo no sabe de tu tesorería: la reserva que quieres conservar, las líneas de crédito que tienes y la caja que no puedes usar. Solo la administración lo cambia, y cada cambio queda en el registro de accesos.</p>
      </header>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <Liquidity />
      </Suspense>
    </div>
  );
}
