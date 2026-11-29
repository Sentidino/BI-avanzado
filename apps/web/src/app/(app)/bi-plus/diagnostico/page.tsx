import type { Metadata } from "next";
import { Suspense } from "react";

import { MarginBridge } from "@/components/bi-plus/margin-bridge";
import { SalesBridge } from "@/components/bi-plus/sales-bridge";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { DataTable } from "@/components/data-table/data-table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getDiagnostic, getMarginBridge } from "@/lib/bi-plus";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact, formatPercent } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Diagnóstico de negocio" };

type Search = { empresa?: string; dias_cobro?: string; dias_inventario?: string; dias_pago?: string };

const field = "h-9 w-24 rounded-md border border-input bg-card px-2.5 text-right text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Días de la estimación de circulante: enteros entre 0 y 365; si no, el valor por defecto. */
const days = (raw: string | undefined) => {
  const value = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(value) && value >= 0 && value <= 365 ? value : 10;
};

async function Diagnostic({ search }: { search: Promise<Search> }) {
  const params = await search;
  const user = await getCurrentUser();
  const query = { dias_cobro: days(params.dias_cobro), dias_inventario: days(params.dias_inventario), dias_pago: days(params.dias_pago) };
  const empresa = Number.parseInt(params.empresa ?? "", 10);
  const scope = Number.isInteger(empresa) && empresa >= 0 ? { empresa } : {};
  const [loaded, marginLoaded] = await Promise.all([attempt(getDiagnostic(user.tenantId, { ...query, ...scope })), attempt(getMarginBridge(user.tenantId, scope.empresa))]);
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/diagnostico" />;
  const data = loaded.data;
  if (data.empresas.length === 0) {
    return (
      <Alert>
        <AlertTitle>Todavía no hay ventas que analizar</AlertTitle>
        <AlertDescription>El diagnóstico necesita ingresos publicados en los últimos 24 meses. Sincroniza con Odoo y asigna las cuentas a sus líneas en Ajustes &gt; Plan de cuentas.</AlertDescription>
      </Alert>
    );
  }
  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      <p className="text-[13px] text-muted-foreground">
        Últimos 12 meses ({formatDate(data.periodo_actual.desde)} a {formatDate(data.periodo_actual.hasta)}) frente a los 12 anteriores ({formatDate(data.periodo_anterior.desde)} a{" "}
        {formatDate(data.periodo_anterior.hasta)}). {data.aviso}
      </p>

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Días de la estimación de circulante">
        {params.empresa ? <input type="hidden" name="empresa" value={params.empresa} /> : null}
        {(
          [
            ["dias_cobro", "Días de cobro ganados", query.dias_cobro],
            ["dias_inventario", "Días de inventario ganados", query.dias_inventario],
            ["dias_pago", "Días de pago ampliados", query.dias_pago],
          ] as const
        ).map(([name, label, value]) => (
          <label key={name} className="grid gap-1 text-[13px] font-medium">
            {label}
            <input name={name} type="number" min={0} max={365} defaultValue={value} className={field} />
          </label>
        ))}
        <button type="submit" className="h-9 cursor-pointer rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
          Recalcular
        </button>
      </form>

      {data.empresas.map((company) => (
        <section key={company.empresa_id ?? "sin-empresa"} aria-label={`Diagnóstico de ${company.empresa ?? "la empresa"}`} className="grid min-w-0 gap-6 [&>*]:min-w-0">
          <h2 className="text-xl font-semibold tracking-tight">{company.empresa ?? "Sin empresa"}</h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            <div className="rounded-xl border bg-card p-4">
              <dt className="text-muted-foreground">Ventas, últimos 12 meses</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(company.ventas_actual)}</dd>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <dt className="text-muted-foreground">Ventas, 12 meses anteriores</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(company.ventas_anterior)}</dd>
            </div>
            <div className="rounded-xl border bg-card p-4">
              <dt className="text-muted-foreground">Variación</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(company.variacion)}</dd>
            </div>
          </dl>

          <SalesBridge steps={company.puente} moneda={company.moneda} />
          <p className="text-[13px] text-muted-foreground">
            Residuo de redondeo: {formatEurosExact(company.residuo)}. Hay {company.productos_comparables} productos comparables de {company.productos_total}; el detalle muestra los de más efecto.
          </p>

          {(() => {
            const margin = marginLoaded.ok ? marginLoaded.data.empresas.find((m) => m.empresa_id === company.empresa_id) : undefined;
            if (!marginLoaded.ok) return <p className="text-[13px] text-muted-foreground">No se ha podido calcular el puente de margen: {marginLoaded.error}</p>;
            if (!margin) return null;
            return (
              <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
                <SectionTitle title="Puente de margen y causas" lead="Qué mueve el margen bruto: precio, coste unitario, volumen y mezcla. Las explicaciones son hipótesis con la evidencia que falta, no causas confirmadas." />
                <MarginBridge steps={margin.puente} moneda={margin.moneda} />
                <p className="text-[13px] text-muted-foreground">
                  Residuo de redondeo: {formatEurosExact(margin.residuo)}. {margin.productos_comparables} productos comparables de {margin.productos_total}. Ventas con coste vinculado: {margin.cobertura.porcentaje === null ? "no evaluable" : formatPercent(Number(margin.cobertura.porcentaje) * 100)}.
                </p>
                <ul className="grid gap-2">
                  {margin.arbol.hijos
                    .filter((node) => node.hipotesis.length > 0)
                    .map((node) => (
                      <li key={node.id} className="rounded-xl border bg-card p-4 text-[13px]">
                        <p className="font-medium">
                          {node.nombre}: <span className="tabular-nums">{formatEurosExact(node.valor)}</span>
                        </p>
                        {node.productos.length > 0 ? (
                          <p className="mt-1 text-muted-foreground">Pesan más: {node.productos.map((p) => `${p.producto} (${formatEurosExact(p.valor)})`).join(", ")}.</p>
                        ) : null}
                        <p className="mt-1 text-muted-foreground">Hipótesis: {node.hipotesis.join(" ")}</p>
                        <p className="mt-1 text-muted-foreground">Para confirmarlo falta: {node.falta_evidencia.join(" ")}</p>
                      </li>
                    ))}
                </ul>
              </div>
            );
          })()}

          <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
            <SectionTitle title="Detalle por producto" lead="Efecto de cada producto comparable en el volumen, la mezcla y el precio." />
            <DataTable
              caption={`Efecto por producto de ${company.empresa ?? "la empresa"}`}
              rowKey="producto_id"
              search="Busca un producto"
              exportName="diagnostico-por-producto"
              pageSize={10}
              columns={[
                { id: "producto", label: "Producto", kind: "text", hideable: false },
                { id: "ventas_anterior", label: "Ventas anteriores", kind: "money" },
                { id: "ventas_actual", label: "Ventas actuales", kind: "money" },
                { id: "efecto_volumen", label: "Volumen", kind: "money" },
                { id: "efecto_mezcla", label: "Mezcla", kind: "money" },
                { id: "efecto_precio", label: "Precio", kind: "money" },
              ]}
              rows={company.productos.map((row) => ({ ...row, producto_id: String(row.producto_id) }))}
            />
          </div>

          <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
            <SectionTitle title="Rentabilidad y cobertura de costes" lead="Margen solo donde hay coste vinculado. Sin coste, no hay margen." />
            <p className="text-sm">
              {company.rentabilidad.cobertura.porcentaje === null
                ? "Sin ventas que cubrir."
                : `El ${formatPercent(Number(company.rentabilidad.cobertura.porcentaje) * 100)} de las ventas (${formatEurosExact(company.rentabilidad.cobertura.ventas_con_coste)} de ${formatEurosExact(company.rentabilidad.cobertura.ventas_empresa)}) tiene un coste de ventas vinculado.`}
            </p>
            {(
              [
                ["productos", "Producto", company.rentabilidad.productos],
                ["clientes", "Cliente", company.rentabilidad.clientes],
              ] as const
            ).map(([kind, label, rows]) => (
              <DataTable
                key={kind}
                caption={`Rentabilidad por ${kind === "productos" ? "producto" : "cliente"} de ${company.empresa ?? "la empresa"}`}
                rowKey="id"
                search={`Busca un ${label.toLowerCase()}`}
                exportName={`rentabilidad-por-${kind === "productos" ? "producto" : "cliente"}`}
                pageSize={10}
                columns={[
                  { id: "nombre", label, kind: "text", hideable: false },
                  { id: "ventas", label: "Ventas", kind: "money" },
                  { id: "coste", label: "Coste vinculado", kind: "money", empty: "Sin coste" },
                  { id: "margen", label: "Margen", kind: "money", empty: "No evaluable" },
                  { id: "margen_pct", label: "Margen %", kind: "percent", empty: "No evaluable" },
                ]}
                rows={rows.map((row) => ({ id: String(row.id), nombre: row.nombre, ventas: row.ventas, coste: row.coste, margen: row.margen, margen_pct: row.margen_pct }))}
              />
            ))}
            <ul className="grid list-disc gap-1 pl-5 text-[13px] text-muted-foreground">
              {company.rentabilidad.notas.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>

          <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
            <SectionTitle title="Liberación de circulante" lead="Capital que se liberaría una sola vez. No es beneficio ni caja recurrente." />
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full min-w-[560px] text-sm">
                <caption className="sr-only">Estimación de liberación de circulante</caption>
                <thead className="text-left text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2 font-medium">Palanca</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Días</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Base anual</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Capital liberado</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ["Cobro a clientes (sobre ventas)", company.circulante.cobro],
                      ["Inventario (sobre coste de ventas)", company.circulante.inventario],
                      ["Pago a proveedores (sobre coste de ventas)", company.circulante.pago],
                    ] as const
                  ).map(([name, line]) => (
                    <tr key={name} className="border-b last:border-0">
                      <th scope="row" className="px-4 py-2 text-left font-medium">{name}</th>
                      <td className="px-4 py-2 text-right tabular-nums">{line.dias}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatEurosExact(line.base)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatEurosExact(line.liberacion)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="grid list-disc gap-1 pl-5 text-[13px] text-muted-foreground">
              {company.circulante.notas.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>

          <div className="grid min-w-0 gap-3 [&>*]:min-w-0">
            <SectionTitle title="Punto de equilibrio" lead="Ventas anuales a partir de las cuales los costes fijos quedan cubiertos." />
            {company.equilibrio.punto_equilibrio !== null ? (
              <dl className="grid gap-3 text-sm sm:grid-cols-4">
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-muted-foreground">Punto de equilibrio</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(company.equilibrio.punto_equilibrio)}</dd>
                </div>
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-muted-foreground">Costes fijos</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(company.equilibrio.costes_fijos ?? "0")}</dd>
                </div>
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-muted-foreground">Tasa de contribución</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">{formatPercent(Number(company.equilibrio.tasa_contribucion ?? "0") * 100)}</dd>
                </div>
                <div className="rounded-xl border bg-card p-4">
                  <dt className="text-muted-foreground">Margen de seguridad</dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(company.equilibrio.margen_seguridad ?? "0.00")}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-sm text-muted-foreground">No evaluable: {company.equilibrio.motivo}</p>
            )}
            {company.equilibrio.convencion ? <p className="text-[13px] text-muted-foreground">{company.equilibrio.convencion}</p> : null}
          </div>
        </section>
      ))}
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<Search> }) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Diagnóstico de negocio"
        lead="Cómo ha cambiado la facturación (volumen, mezcla y precio), cuánto capital podría liberar el circulante y cuándo se cubren los costes fijos. Todo calculado en el motor sobre la copia de Odoo."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Diagnostic search={searchParams} />
      </Suspense>
    </div>
  );
}
