import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CancelOverride, OverrideForm } from "@/components/bi-plus/parameter-forms";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getTaxParameters } from "@/lib/bi-plus";
import { TAX_LABELS, TERRITORY_LABELS } from "@/lib/bi-plus-labels";
import type { TaxParameters } from "@/lib/bi-plus-schema";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Parámetros fiscales" };

type Row = TaxParameters["parametros"][number];

const exact = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 6 });
const SUFFIX: Record<Row["unidad"], string> = { porcentaje: " %", moneda: " €", dias: " días", unidades: "" };
/** Valor legal tal cual, sin redondear: 5,2 % no es 5 %. */
const show = (value: string, unit: Row["unidad"]) => `${exact.format(Number(value))}${SUFFIX[unit]}`;
const link = "font-medium text-foreground underline underline-offset-4 hover:no-underline";
const pill = "inline-block rounded-full border px-2 py-0.5 text-[11px] font-medium";

function Applied({ row }: { row: Row }) {
  if (row.valor_aplicado === null) {
    return (
      <>
        <span className="font-semibold">No se aplica</span>
        <span className="block text-[13px] text-muted-foreground">{row.catalogo ? "El valor del catálogo está en borrador o fuera de vigencia: los controles que lo necesitan quedan pendientes." : "Sin valor vigente."}</span>
      </>
    );
  }
  return (
    <>
      <span className="font-semibold tabular-nums">{show(row.valor_aplicado, row.unidad)}</span>
      <span className="block text-[13px] text-muted-foreground">{row.origen === "cliente" ? "Ajuste manual de este cliente" : "Catálogo común verificado"}</span>
    </>
  );
}

async function Parameters({ search }: { search: Promise<{ empresa?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const wanted = Number.parseInt(params.empresa ?? "", 10);
  const loaded = await attempt(getTaxParameters(user.tenantId, Number.isInteger(wanted) && wanted >= 0 ? wanted : undefined));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/fiscalidad/parametros" />;
  const { empresas, empresa, territorio, parametros, ajustes, version_catalogo } = loaded.data;
  if (empresa === null) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay empresas</AlertTitle>
        <AlertDescription>Los parámetros dependen del territorio de cada empresa de Odoo. Sincroniza primero.</AlertDescription>
      </Alert>
    );
  }
  const canAdjust = can(user.role, "fiscal.ajustar_parametro");
  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <p className="max-w-[72ch] text-[13px] text-muted-foreground">
          <span className="font-medium text-foreground">{empresa.nombre}.</span> {territorio ? `Territorio fiscal: ${TERRITORY_LABELS[territorio]}.` : "Sin territorio fiscal: no se le puede asignar ningún parámetro del catálogo."} Catálogo común, versión{" "}
          {version_catalogo}. Un valor en borrador se enseña pero no calcula; solo calcula uno verificado por un profesional o un ajuste manual de este cliente.
        </p>
        {empresas.length > 1 ? (
          <form method="get" className="flex items-end gap-2">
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
            <button type="submit" className="h-9 cursor-pointer rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
              Ver
            </button>
          </form>
        ) : null}
      </div>

      <section aria-labelledby="valores" className="grid gap-3">
        <SectionTitle id="valores" title="Valores" lead="El valor del catálogo, con su fuente oficial, y el que se aplica hoy a esta empresa." />
        {parametros.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay parámetros para el territorio de esta empresa.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[860px] text-sm">
              <caption className="sr-only">Parámetros fiscales de {empresa.nombre}</caption>
              <thead className="text-left text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className="px-4 py-2 font-medium">Parámetro</th>
                  <th scope="col" className="px-4 py-2 font-medium">Catálogo común</th>
                  <th scope="col" className="px-4 py-2 font-medium">Fuente</th>
                  <th scope="col" className="px-4 py-2 font-medium">Se aplica hoy</th>
                </tr>
              </thead>
              <tbody>
                {parametros.map((row) => (
                  <tr key={row.id} className="border-b align-top last:border-0">
                    <th scope="row" className="px-4 py-3 text-left font-medium">
                      {row.nombre}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {TAX_LABELS[row.impuesto]} · {row.id}
                      </span>
                    </th>
                    <td className="px-4 py-3">
                      {row.catalogo ? (
                        <>
                          <span className="tabular-nums">{show(row.catalogo.valor, row.unidad)}</span>{" "}
                          <span className={cn(pill, row.catalogo.estado === "verified" ? "border-success/40 text-success" : "text-muted-foreground")}>{row.catalogo.estado === "verified" ? "Verificado" : "Borrador"}</span>
                          <span className="block text-[13px] text-muted-foreground">
                            {row.catalogo.vigente_desde ? `En vigor desde el ${formatDate(row.catalogo.vigente_desde)}` : "Fecha de efectos sin contrastar"}
                            {row.catalogo.revisor ? `. Revisor: ${row.catalogo.revisor}` : ". Sin revisor"}.
                          </span>
                          {row.catalogo.notas ? <span className="mt-1 block max-w-[44ch] text-xs text-muted-foreground">{row.catalogo.notas}</span> : null}
                        </>
                      ) : (
                        <span className="text-muted-foreground">Propio de este cliente</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {row.catalogo ? (
                        <a href={row.catalogo.url_oficial} target="_blank" rel="noreferrer" className={link}>
                          {row.catalogo.articulo}
                        </a>
                      ) : (
                        <span className="text-muted-foreground">Sin fuente oficial</span>
                      )}
                      {row.catalogo ? <span className="block max-w-[36ch] text-xs text-muted-foreground">{row.catalogo.base_legal}</span> : null}
                    </td>
                    <td className="px-4 py-3">
                      <Applied row={row} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="ajustes" className="grid gap-4">
        <SectionTitle id="ajustes" title="Ajustes manuales de este cliente" lead="Un ajuste sustituye al catálogo para este cliente mientras esté vigente. No se borra: se anula, y queda quién lo hizo." />
        {ajustes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No hay ningún ajuste manual.</p>
        ) : (
          <ul className="grid gap-2">
            {ajustes.map((item) => (
              <li key={item.id} className="grid gap-2 rounded-xl border bg-card px-4 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
                <div>
                  <span className="font-medium">{item.parametro}</span>: <span className="tabular-nums">{exact.format(Number(item.valor))}</span>, {item.empresa_id === null ? "todas las empresas" : "solo esta empresa"}, desde el{" "}
                  {formatDate(item.vigente_desde)}
                  {item.vigente_hasta ? ` hasta el ${formatDate(item.vigente_hasta)}` : ""}.
                  <span className="block text-[13px] text-muted-foreground">
                    {item.motivo} {item.autor ? `Por ${item.autor}.` : ""}
                  </span>
                </div>
                {canAdjust ? <CancelOverride id={item.id} /> : null}
              </li>
            ))}
          </ul>
        )}
        {canAdjust ? (
          <div className="rounded-xl border bg-card p-5 sm:p-6">
            <h3 className="text-base font-semibold tracking-tight">Nuevo ajuste</h3>
            <p className="mt-1 mb-4 max-w-[70ch] text-sm text-muted-foreground">Úsalo solo cuando este cliente tenga un valor distinto confirmado por su asesoría. Sentidiño no verifica los ajustes manuales.</p>
            <OverrideForm empresa={empresa.id} empresaNombre={empresa.nombre} parametros={parametros.map((row) => ({ id: row.id, nombre: row.nombre }))} />
          </div>
        ) : (
          <p className="text-[13px] text-muted-foreground">Los ajustes los hace la administración del cliente o su asesoría.</p>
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

export default function Page({ searchParams }: { searchParams: Promise<{ empresa?: string }> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Parámetros fiscales" lead="Tipos y porcentajes que usan los controles fiscales. Los comunes salen del BOE y llegan a todos los clientes; cada cliente puede ajustar el suyo con un motivo." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Parameters search={searchParams} />
      </Suspense>
    </div>
  );
}
