import { Repeat } from "lucide-react";
import Link from "next/link";

import { ClientProfitChart } from "@/components/clientes/profit-chart";
import { SubscriptionBadge } from "@/components/clientes/subscription-badge";
import { FilterBar } from "@/components/dashboard/filter-bar";
import { DashboardError } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getClientRanking, type ClientRankingRow } from "@/lib/clients";
import { selectedCompany } from "@/lib/company";
import { getCompanies } from "@/lib/dashboard";
import { attempt } from "@/lib/engine";
import { filterHref, parseFilters } from "@/lib/filters";
import { formatEurosExact, formatPercent } from "@/lib/format";
import { todayInMadrid } from "@/lib/periods";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

export type RankingView = "rentabilidad" | "facturacion";

const PATHS: Record<RankingView, string> = { rentabilidad: "/clientes/ranking", facturacion: "/clientes/ranking/facturacion" };
const VIEWS: { id: RankingView; label: string }[] = [
  { id: "rentabilidad", label: "Por rentabilidad" },
  { id: "facturacion", label: "Por facturación" },
];
const NOT_EVALUABLE = "No evaluable";
/** Clientes que caben en la gráfica sin que deje de leerse; la tabla los enseña todos. */
const CHART_ROWS = 15;
/** Las columnas de suscripción llevan un fondo propio además de su rótulo: se distinguen de un vistazo. */
const SUB = "bg-primary/5";

function money(value: string | null): string {
  return value === null ? NOT_EVALUABLE : formatEurosExact(value);
}

function Tile({ label, value, detail, subscription = false }: { label: string; value: string; detail?: string; subscription?: boolean }) {
  return (
    <div className={cn("min-w-0 rounded-xl border bg-card p-4", subscription && "border-primary/30 bg-primary/5")}>
      <dt className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        {subscription ? <Repeat aria-hidden className="size-3.5 text-primary" /> : null}
        {label}
      </dt>
      <dd className="mt-1 text-2xl font-semibold tracking-[-0.01em] tabular-nums">{value}</dd>
      {detail ? <dd className="mt-1 text-[13px] text-muted-foreground">{detail}</dd> : null}
    </div>
  );
}

/** Orden de la vista: por rentabilidad, los no evaluables van al final, por facturación. */
function ordered(rows: ClientRankingRow[], view: RankingView): ClientRankingRow[] {
  if (view === "facturacion") return [...rows].sort((a, b) => a.posicion_facturacion - b.posicion_facturacion);
  return [...rows].sort((a, b) => (a.posicion_rentabilidad ?? Infinity) - (b.posicion_rentabilidad ?? Infinity) || a.posicion_facturacion - b.posicion_facturacion);
}

export async function RankingContent({ view, search }: { view: RankingView; search: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await search;
  const user = await getCurrentUser();
  const path = PATHS[view];
  const state = parseFilters(raw, todayInMadrid(), await selectedCompany(user.tenantId));
  const loaded = await attempt(Promise.all([getCompanies(user.tenantId), getClientRanking(user.tenantId, state.range, state.company)]));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={path} />;
  const [companies, data] = loaded.data;
  const totals = data.totales;
  const rows = ordered(data.clientes, view);
  const th = "px-3 py-2 font-medium whitespace-nowrap";
  const td = "px-3 py-2 whitespace-nowrap";
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <FilterBar path={path} state={state} companies={companies} />

      <nav aria-label="Orden del ranking" className="inline-flex w-fit rounded-lg border p-0.5">
        {VIEWS.map((item) => (
          <Link
            key={item.id}
            href={filterHref(PATHS[item.id], state)}
            aria-current={item.id === view ? "page" : undefined}
            className={cn("rounded-md px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50", item.id === view ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      {data.suscripciones_disponibles ? null : (
        <Alert>
          <AlertTitle>Sin datos de suscripciones</AlertTitle>
          <AlertDescription>Este Odoo todavía no ha enviado datos de suscripciones (módulo no instalado o pendiente de sincronizar). Mientras tanto, todo cuenta como venta puntual.</AlertDescription>
        </Alert>
      )}

      <dl aria-label="Totales del periodo" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Facturación total" value={formatEurosExact(totals.facturacion)} detail={`${totals.clientes} ${totals.clientes === 1 ? "cliente" : "clientes"} con ventas`} />
        <Tile
          subscription
          label="Suscripciones"
          value={formatEurosExact(totals.suscripciones)}
          detail={`${totals.suscripciones_pct === null ? "Sin ventas" : `${formatPercent(totals.suscripciones_pct)} de la facturación`} · ${totals.clientes_con_suscripcion} ${totals.clientes_con_suscripcion === 1 ? "cliente" : "clientes"}`}
        />
        <Tile label="Venta puntual" value={formatEurosExact(totals.resto)} detail="Todo lo que no es suscripción" />
        <Tile
          label="Margen"
          value={money(totals.margen)}
          detail={totals.margen === null ? "Sin coste vinculado ni costes de proyecto" : `${totals.margen_pct === null ? "" : `${formatPercent(totals.margen_pct)} · `}suscripciones ${money(totals.margen_suscripciones)} · puntual ${money(totals.margen_resto)}`}
        />
      </dl>
      <p className="text-[13px] text-muted-foreground">
        <SubscriptionBadge className="mr-2">Hoy</SubscriptionBadge>
        {totals.suscripciones_activas} {totals.suscripciones_activas === 1 ? "contrato de suscripción activo" : "contratos de suscripción activos"}, con {formatEurosExact(totals.mrr)} de ingreso mensual recurrente.
        {totals.coste !== null && totals.coste_proyectos !== null ? ` Compras y gastos: ${formatEurosExact(totals.coste)}, de ellos ${formatEurosExact(totals.coste_proyectos)} de proyectos (${totals.clientes_con_proyectos} ${totals.clientes_con_proyectos === 1 ? "cliente tiene" : "clientes tienen"} proyectos con costes).` : ""}
        {totals.cobertura_pct === null || totals.margen === null ? "" : ` El margen cubre el ${formatPercent(totals.cobertura_pct)} de las ventas (las que tienen coste vinculado).`}
      </p>

      {rows.length > 0 ? (
        <ClientProfitChart
          title={view === "rentabilidad" ? `Ventas frente a compras y gastos: los ${Math.min(rows.length, CHART_ROWS)} clientes más rentables` : `Ventas frente a compras y gastos: los ${Math.min(rows.length, CHART_ROWS)} clientes que más facturan`}
          description="Lo que factura cada cliente y lo que cuesta servirle (coste de ventas de sus productos y costes de sus proyectos), en el mismo eje: la distancia entre las barras es el margen. Sin barra de coste, la rentabilidad no es evaluable."
          rows={rows.slice(0, CHART_ROWS).map((row) => ({ id: row.id, nombre: row.nombre, suscripciones: row.suscripciones.facturacion, resto: row.resto.facturacion, costeProducto: row.coste_producto, costeProyectos: row.coste_proyectos, coste: row.coste, proyectos: row.proyectos.map((project) => project.nombre), margen: row.margen, margenPct: row.margen_pct }))}
        />
      ) : null}

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay ventas a clientes en este periodo.</p>
      ) : (
        <div className="relative overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-max border-collapse text-[13px] tabular-nums">
            <caption className="sr-only">{view === "rentabilidad" ? "Clientes de más a menos rentabilidad, con las suscripciones aparte" : "Clientes de más a menos facturación, con las suscripciones aparte"}</caption>
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th scope="col" rowSpan={2} className={cn(th, "text-right")}>
                  N.º
                </th>
                <th scope="col" rowSpan={2} className={cn(th, "text-left")}>
                  Cliente
                </th>
                <th scope="col" rowSpan={2} className={cn(th, "text-right")}>
                  Facturación total
                </th>
                <th scope="colgroup" colSpan={3} className={cn(th, SUB, "text-center text-primary")}>
                  <span className="inline-flex items-center gap-1.5">
                    <Repeat aria-hidden className="size-3.5" />
                    Suscripciones
                  </span>
                </th>
                <th scope="col" rowSpan={2} className={cn(th, "text-right")}>
                  Venta puntual
                </th>
                <th scope="col" rowSpan={2} className={cn(th, "text-right")}>
                  Compras y gastos
                </th>
                <th scope="col" rowSpan={2} className={cn(th, "text-right")}>
                  Margen total
                </th>
                <th scope="col" rowSpan={2} className={cn(th, "text-right")}>
                  Margen %
                </th>
              </tr>
              <tr className="border-b">
                <th scope="col" className={cn(th, SUB, "text-right")}>
                  Facturado
                </th>
                <th scope="col" className={cn(th, SUB, "text-right")}>
                  Margen
                </th>
                <th scope="col" className={cn(th, SUB, "text-left")}>
                  Contratos hoy
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const position = view === "rentabilidad" ? row.posicion_rentabilidad : row.posicion_facturacion;
                const sub = row.suscripciones;
                const hasSub = sub.activas > 0 || Number(sub.facturacion) !== 0;
                return (
                  <tr key={row.id} className="border-b last:border-b-0">
                    <td className={cn(td, "text-right text-muted-foreground")}>{position ?? "—"}</td>
                    <th scope="row" className={cn(td, "text-left font-medium")}>
                      <Link href={`/clientes/${row.id}`} className="underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                        {row.nombre}
                      </Link>
                      {hasSub ? <SubscriptionBadge className="ml-2">Suscripción</SubscriptionBadge> : null}
                    </th>
                    <td className={cn(td, "text-right font-medium")}>{formatEurosExact(row.facturacion)}</td>
                    <td className={cn(td, SUB, "text-right")}>
                      {hasSub ? formatEurosExact(sub.facturacion) : <span className="text-muted-foreground">—</span>}
                      {hasSub && sub.peso_pct !== null ? <span className="block text-[12px] text-muted-foreground">{formatPercent(sub.peso_pct)} del cliente</span> : null}
                    </td>
                    <td className={cn(td, SUB, "text-right", sub.margen === null && "text-muted-foreground")}>{hasSub ? money(sub.margen) : "—"}</td>
                    <td className={cn(td, SUB, "text-left")}>
                      {sub.activas > 0 ? (
                        <>
                          {sub.activas} {sub.activas === 1 ? "activo" : "activos"}
                          <span className="block text-[12px] text-muted-foreground">{formatEurosExact(sub.mrr)} al mes</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">{hasSub ? "Ninguno activo" : "—"}</span>
                      )}
                    </td>
                    <td className={cn(td, "text-right")}>{formatEurosExact(row.resto.facturacion)}</td>
                    <td className={cn(td, "text-right", row.coste === null && "text-muted-foreground")}>
                      {money(row.coste)}
                      {row.coste_proyectos !== null ? (
                        <span className="block text-[12px] text-muted-foreground">
                          {formatEurosExact(row.coste_proyectos)} de {row.proyectos.length} {row.proyectos.length === 1 ? "proyecto" : "proyectos"}
                        </span>
                      ) : null}
                    </td>
                    <td className={cn(td, "text-right", row.margen === null && "text-muted-foreground")}>{money(row.margen)}</td>
                    <td className={cn(td, "text-right", row.margen_pct === null && "text-muted-foreground")}>
                      {row.margen_pct === null ? NOT_EVALUABLE : formatPercent(row.margen_pct)}
                      {row.evaluable && row.cobertura_pct !== null && Number(row.cobertura_pct) < 100 ? <span className="block text-[12px] text-muted-foreground">sobre el {formatPercent(row.cobertura_pct)} de sus ventas</span> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t font-semibold">
                <td className={td} />
                <th scope="row" className={cn(td, "text-left")}>
                  Total
                </th>
                <td className={cn(td, "text-right")}>{formatEurosExact(totals.facturacion)}</td>
                <td className={cn(td, SUB, "text-right")}>{formatEurosExact(totals.suscripciones)}</td>
                <td className={cn(td, SUB, "text-right")}>{money(totals.margen_suscripciones)}</td>
                <td className={cn(td, SUB, "text-left")}>
                  {totals.suscripciones_activas} · {formatEurosExact(totals.mrr)} al mes
                </td>
                <td className={cn(td, "text-right")}>{formatEurosExact(totals.resto)}</td>
                <td className={cn(td, "text-right")}>{money(totals.coste)}</td>
                <td className={cn(td, "text-right")}>{money(totals.margen)}</td>
                <td className={cn(td, "text-right")}>{totals.margen_pct === null ? NOT_EVALUABLE : formatPercent(totals.margen_pct)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {data.mostrados < totals.clientes ? (
        <p className="text-[13px] text-muted-foreground">
          Se muestran los {data.mostrados} clientes de más facturación de {totals.clientes}; los totales cuentan todos.
        </p>
      ) : null}
      {view === "rentabilidad" && totals.clientes_evaluables < totals.clientes ? (
        <p className="text-[13px] text-muted-foreground">
          {totals.clientes - totals.clientes_evaluables} {totals.clientes - totals.clientes_evaluables === 1 ? "cliente no tiene" : "clientes no tienen"} coste vinculado a sus ventas: su rentabilidad no es evaluable y van al final, sin número.
        </p>
      ) : null}
      <ul className="grid list-disc gap-1 pl-5 text-[13px] text-muted-foreground">
        {data.notas.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </div>
  );
}
