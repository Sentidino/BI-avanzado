import Link from "next/link";

import { PortfolioEconomyChart, PortfolioMarginChart, type PortfolioRow } from "@/components/proyectos/project-charts";
import { DataTable, OdooLink, Tile, cell } from "@/components/proyectos/parts";
import { SeverityBadge } from "@/components/proyectos/severity-badge";
import { DashboardError } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact, formatPercent } from "@/lib/format";
import { belowMargin, odooStatusLabel, SEVERITY_ORDER, worstSeverity, type Severity } from "@/lib/project-view";
import { getProjectAlerts, getProjectPortfolio } from "@/lib/projects";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

/** Proyectos que caben en las gráficas sin que dejen de leerse; la tabla los enseña todos. */
const CHART_ROWS = 15;

const money = (value: string | null) => (value === null ? "No evaluable" : formatEurosExact(value));

export async function PortfolioContent() {
  const user = await getCurrentUser();
  const loaded = await attempt(Promise.all([getProjectPortfolio(user.tenantId), getProjectAlerts(user.tenantId)]));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/proyectos" />;
  const [portfolio, alerts] = loaded.data;
  const severity = new Map<string, Severity>(alerts.proyectos.map((item) => [item.proyecto_id, item.gravedad]));
  const floor = alerts.umbrales.margen_minimo_pct;
  const totals = portfolio.totales;
  // Primero los que más preocupan: gravedad y, a igual gravedad, el que más ha gastado. Sin alertas, al final.
  const rank = (id: string) => (severity.has(id) ? SEVERITY_ORDER[severity.get(id)!] : 3);
  const rows = [...portfolio.proyectos].sort((a, b) => rank(a.id) - rank(b.id) || Number(b.costes) - Number(a.costes));
  const costOf = (project: (typeof rows)[number], type: string) => project.costes_por_tipo.find((cost) => cost.tipo === type)?.importe ?? "0";
  const chartRows: PortfolioRow[] = [...portfolio.proyectos]
    .filter((project) => Number(project.ingresos) !== 0 || Number(project.costes) !== 0)
    .sort((a, b) => Number(b.ingresos) + Number(b.costes) - (Number(a.ingresos) + Number(a.costes)))
    .slice(0, CHART_ROWS)
    .map((project) => ({ id: project.id, nombre: project.nombre, cliente: project.cliente, ingresos: project.ingresos, personal: costOf(project, "personal"), compras: costOf(project, "compras"), otros: costOf(project, "otros_gastos"), sinClasificar: costOf(project, "sin_clasificar"), margen: project.margen, margenPct: project.margen_pct }));
  const worst = worstSeverity(alerts.proyectos.map((item) => item.gravedad));
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <dl aria-label="Totales de la cartera" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Proyectos" value={String(totals.proyectos)} detail={alerts.proyectos_con_alertas === 0 ? "Ninguno con alertas" : `${alerts.proyectos_con_alertas} con alertas · ${alerts.resumen.critica} críticas`} tone={alerts.resumen.critica > 0 ? "bad" : undefined} />
        <Tile label="Ingresos" value={formatEurosExact(totals.ingresos)} detail="Apuntes analíticos de todas las empresas" />
        <Tile label="Costes" value={formatEurosExact(totals.costes)} detail={totals.excluido === "0.00" ? undefined : `Aparte, sin contar: ${formatEurosExact(totals.excluido)} (financiero, impuestos, amortizaciones)`} />
        <Tile label="Margen" value={money(totals.margen)} detail={totals.margen_pct === null ? "Sin apuntes con los que medirlo" : `${formatPercent(totals.margen_pct)} de lo facturado · mínimo ${formatPercent(floor)}`} tone={belowMargin(totals.margen_pct, floor) ? "bad" : undefined} />
      </dl>

      {worst === "critica" ? (
        <Alert variant="destructive">
          <AlertTitle>
            {alerts.resumen.critica} {alerts.resumen.critica === 1 ? "alerta crítica" : "alertas críticas"} en {alerts.proyectos_con_alertas} {alerts.proyectos_con_alertas === 1 ? "proyecto" : "proyectos"}
          </AlertTitle>
          <AlertDescription>
            <Link href="/proyectos/alertas" className="underline underline-offset-4">
              Ver todas las alertas
            </Link>{" "}
            frente a los umbrales fijados: margen mínimo {formatPercent(floor)}, retraso de {alerts.umbrales.retraso_dias} días y sobrecoste del {formatPercent(alerts.umbrales.sobrecoste_pct)}.
          </AlertDescription>
        </Alert>
      ) : null}

      {chartRows.length > 0 ? <PortfolioEconomyChart rows={chartRows} /> : null}
      {chartRows.length > 0 ? <PortfolioMarginChart rows={chartRows} floor={floor} /> : null}

      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay proyectos. Cuando Odoo envíe proyectos o cuentas analíticas con cliente, aparecerán aquí.</p>
      ) : (
        <DataTable
          caption="Cartera de proyectos, de más a menos preocupante"
          columns={[{ label: "Proyecto" }, { label: "Estado" }, { label: "Cliente" }, { label: "Responsable" }, { label: "Plazo" }, { label: "Ingresos", right: true }, { label: "Costes", right: true }, { label: "Margen", right: true }, { label: "Vendido", right: true }, { label: "Pendiente de facturar", right: true }]}
        >
          {rows.map((project) => {
            const low = belowMargin(project.margen_pct, floor);
            return (
              <tr key={project.id} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, "text-left font-medium")}>
                  <Link href={`/proyectos/${project.id}`} className="underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                    {project.nombre}
                  </Link>
                  {project.origen === "cuenta_analitica" ? <span className="ml-2 text-[12px] font-normal text-muted-foreground">cuenta analítica</span> : null}
                  {project.sin_cuenta_analitica ? <span className="ml-2 text-[12px] font-normal text-muted-foreground">sin cuenta analítica</span> : null}
                  <span className="ml-2">
                    <OdooLink href={project.url_odoo}>Odoo</OdooLink>
                  </span>
                </th>
                <td className={cell}>
                  <SeverityBadge severity={severity.get(project.id) ?? null} />
                  <span className="ml-2 text-[12px] text-muted-foreground">{project.origen === "proyecto" ? odooStatusLabel(project.estado_odoo) : ""}</span>
                </td>
                <td className={cell}>{project.cliente ?? <span className="text-muted-foreground">Sin cliente</span>}</td>
                <td className={cell}>{project.responsable ?? <span className="text-muted-foreground">—</span>}</td>
                <td className={cell}>{project.fin ? `hasta ${formatDate(project.fin)}` : <span className="text-muted-foreground">—</span>}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(project.ingresos)}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(project.costes)}</td>
                <td className={cn(cell, "text-right", project.margen === null && "text-muted-foreground", low && "font-medium text-destructive")}>
                  {money(project.margen)}
                  {project.margen_pct !== null ? <span className="block text-[12px]">{formatPercent(project.margen_pct)}{low ? " · bajo el mínimo" : ""}</span> : null}
                </td>
                <td className={cn(cell, "text-right", project.vendido === null && "text-muted-foreground")}>{project.vendido === null ? "—" : formatEurosExact(project.vendido)}</td>
                <td className={cn(cell, "text-right", project.pendiente_de_facturar === null && "text-muted-foreground")}>{project.pendiente_de_facturar === null ? "—" : formatEurosExact(project.pendiente_de_facturar)}</td>
              </tr>
            );
          })}
        </DataTable>
      )}
      <ul className="grid list-disc gap-1 pl-5 text-[13px] text-muted-foreground">
        {portfolio.notas.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>
    </div>
  );
}
