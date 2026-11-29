import Link from "next/link";
import { notFound } from "next/navigation";

import { DashboardError, PageHeader } from "@/components/dashboard/states";
import { CompanyChart, DeviationChart, MarginBridgeChart, MonthlyChart, ProgressChart, SCurveChart } from "@/components/proyectos/project-charts";
import { DataTable, OdooLink, Tile, cell } from "@/components/proyectos/parts";
import { SeverityBadge } from "@/components/proyectos/severity-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { attempt } from "@/lib/engine";
import { formatDate, formatDecimal, formatEurosExact, formatPercent } from "@/lib/format";
import { belowMargin, indexState, odooStatusLabel, progressMeasures, SEVERITY_ORDER } from "@/lib/project-view";
import { getProjectDetail, getProjectDeviations, getProjectProgress } from "@/lib/projects";
import { todayInMadrid } from "@/lib/periods";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";
import { cn } from "@/lib/utils";

const money = (value: string | null) => (value === null ? "No evaluable" : formatEurosExact(value));

export async function ProjectContent({ id }: { id: string }) {
  // Primero la sesión (dato dinámico) y después la fecha de hoy: Next no admite `new Date()` antes.
  const user = await getCurrentUser();
  const loaded = await attempt(Promise.all([getProjectDetail(user.tenantId, id), getProjectProgress(user.tenantId, id), getProjectDeviations(user.tenantId, id)]));
  if (!loaded.ok) {
    return (
      <div className="grid gap-6">
        <PageHeader title="Proyecto" lead="Estado, avance, rentabilidad teórica y real y desviaciones de un proyecto." />
        <DashboardError message={loaded.error} retryHref={`/proyectos/${id}`} />
      </div>
    );
  }
  const [detail, progress, deviations] = loaded.data;
  if (detail === null || progress === null || deviations === null) notFound();
  const currentMonth = todayInMadrid().slice(0, 7);
  const project = detail.proyecto;
  const economy = detail.economia;
  const floor = progress.umbrales.margen_minimo_pct;
  const evm = deviations.valor_ganado;
  const isProject = project.origen === "proyecto";
  const spent = evm.presupuesto_costes !== null && Number(evm.presupuesto_costes) > 0 ? ((Number(economy.costes) / Number(evm.presupuesto_costes)) * 100).toFixed(2) : null;
  const alerts = [...progress.alertas].sort((a, b) => SEVERITY_ORDER[a.gravedad] - SEVERITY_ORDER[b.gravedad]);
  const costState = indexState(evm.indice_de_coste);
  const scheduleState = indexState(evm.indice_de_plazo);
  const lowMargin = belowMargin(economy.margen_pct, floor);
  const th = "text-left";
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <PageHeader title={project.nombre} lead="Estado, avance, rentabilidad teórica y real y desviaciones, con enlaces a cada registro de Odoo." />
      <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
        <SeverityBadge severity={progress.gravedad} />
        {isProject ? <span>Estado en Odoo: {odooStatusLabel(project.estado_odoo)}</span> : <span>Cuenta analítica con cliente, sin proyecto de Odoo</span>}
        {project.cliente ? (
          <span>
            Cliente:{" "}
            {project.cliente_id ? (
              <Link href={`/clientes/${project.cliente_id}`} className="text-primary underline-offset-4 hover:underline">
                {project.cliente}
              </Link>
            ) : (
              project.cliente
            )}
          </span>
        ) : null}
        {project.responsable ? <span>Responsable: {project.responsable}</span> : null}
        {project.inicio || project.fin ? <span>{project.inicio ? formatDate(project.inicio) : "—"} → {project.fin ? formatDate(project.fin) : "—"}</span> : null}
        <OdooLink href={project.url_odoo}>Abrir el proyecto en Odoo</OdooLink>
        <OdooLink href={project.url_cuenta_analitica}>Ver su cuenta analítica</OdooLink>
        {hasRole(user.role, "cliente_admin") ? (
          <Link href={`/proyectos/${id}/presupuesto`} className="text-primary underline-offset-4 hover:underline">
            Editar el presupuesto
          </Link>
        ) : null}
      </p>

      {detail.avisos.map((notice) => (
        <Alert key={notice}>
          <AlertTitle>Ojo con estas cifras</AlertTitle>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ))}

      {alerts.length > 0 ? (
        <section aria-label="Alertas del proyecto" className="grid gap-2">
          <h2 className="text-base font-semibold tracking-tight">Alertas</h2>
          <ul className="grid gap-2">
            {alerts.map((alert) => (
              <li key={alert.codigo} className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-xl border bg-card px-4 py-3 text-sm">
                <SeverityBadge severity={alert.gravedad} />
                <div className="min-w-0">
                  <p className="font-medium">{alert.titulo}</p>
                  <p className="text-muted-foreground">{alert.detalle}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <dl aria-label="Indicadores del proyecto" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Ingresos" value={formatEurosExact(economy.ingresos)} detail={economy.vendido === null ? "Sin pedidos de venta vinculados" : `De ${formatEurosExact(economy.vendido)} vendidos${economy.pendiente_de_facturar === null ? "" : ` · pendiente de facturar ${formatEurosExact(economy.pendiente_de_facturar)}`}`} />
        <Tile label="Costes" value={formatEurosExact(economy.costes)} detail={economy.comprometido !== null && Number(economy.comprometido) > 0 ? `Más ${formatEurosExact(economy.comprometido)} comprometidos en compras sin facturar` : `${formatDecimal(economy.horas_realizadas)} h imputadas`} />
        <Tile label="Margen real" value={money(economy.margen)} detail={economy.margen_pct === null ? "Sin apuntes con los que medirlo" : `${formatPercent(economy.margen_pct)}${lowMargin ? ` · por debajo del mínimo (${formatPercent(floor)})` : ` · mínimo ${formatPercent(floor)}`}`} tone={lowMargin ? "bad" : undefined} />
        <Tile label="Margen teórico" value={money(deviations.margen.teorico)} detail={deviations.margen.teorico_pct === null ? "Sin presupuesto: ni pedidos de venta ni presupuesto propio" : `${formatPercent(deviations.margen.teorico_pct)} · presupuesto ${deviations.presupuesto.fuente === "propio" ? "propio" : "derivado de Odoo"}`} />
        {isProject ? <Tile label="Avance (referencia)" value={progress.avance.referencia_pct === null ? "No medible" : formatPercent(progress.avance.referencia_pct)} detail={progress.avance.referencia_base ? `Por ${progress.avance.referencia_base}${progress.plazo.avance_esperado_pct === null ? "" : ` · calendario ${formatPercent(progress.plazo.avance_esperado_pct)}`}` : "Sin tareas, hitos ni horas con las que medirlo"} tone={progress.plazo.dias_de_retraso > 0 ? "bad" : undefined} /> : null}
        {isProject ? <Tile label="Plazo" value={progress.plazo.fin === null ? "Sin fecha de fin" : progress.plazo.dias_de_retraso > 0 ? `${progress.plazo.dias_de_retraso} días de retraso` : `${progress.plazo.dias_hasta_fin ?? 0} días para el fin`} detail={`Hitos ${progress.hitos.cumplidos}/${progress.hitos.total}${progress.hitos.vencidos ? ` · ${progress.hitos.vencidos} vencidos` : ""} · ${progress.tareas_vencidas.total} tareas vencidas`} tone={progress.plazo.dias_de_retraso > 0 ? "bad" : undefined} /> : null}
        {evm.indice_de_coste !== null ? <Tile label="Índice de coste" value={formatDecimal(evm.indice_de_coste)} detail={costState === "mal" ? "Cuesta más de lo previsto por cada punto de avance" : "Avanza al coste previsto o mejor"} tone={costState === "mal" ? "bad" : undefined} /> : null}
        {evm.coste_previsto_al_cierre !== null ? <Tile label="Previsto al cierre" value={formatEurosExact(evm.coste_previsto_al_cierre)} detail={`Coste frente a ${money(evm.presupuesto_costes)} presupuestados${deviations.margen.previsto_al_cierre === null ? "" : ` · margen ${formatEurosExact(deviations.margen.previsto_al_cierre)}`}`} tone={evm.desviacion_al_cierre !== null && Number(evm.desviacion_al_cierre) < 0 ? "bad" : undefined} /> : null}
      </dl>
      {scheduleState === "mal" ? <p className="-mt-3 text-[13px] text-muted-foreground">Índice de plazo {formatDecimal(evm.indice_de_plazo ?? "0")}: el trabajo hecho va más lento que el calendario.</p> : null}

      <SCurveChart currentMonth={currentMonth} points={deviations.curva.map((point) => ({ mes: point.mes, costePrevisto: point.coste_previsto, ingresoPrevisto: point.ingreso_previsto, costeReal: point.coste_real, ingresoReal: point.ingreso_real }))} />

      {isProject ? <ProgressChart measures={progressMeasures(progress.avance)} expected={progress.plazo.avance_esperado_pct} spent={spent} /> : null}
      <MarginBridgeChart margin={deviations.margen} />
      {deviations.por_tipo.length > 0 ? <DeviationChart rows={deviations.por_tipo.filter((row) => Number(row.presupuesto) !== 0 || Number(row.real) !== 0)} /> : null}
      {detail.por_mes.length > 0 ? <MonthlyChart points={detail.por_mes.map((point) => ({ mes: point.mes, ingresos: point.ingresos, costes: point.costes, margenAcumulado: point.margen_acumulado }))} /> : null}
      <CompanyChart rows={detail.por_empresa.map((row) => ({ empresa: row.empresa ?? "Sin empresa", ingresos: row.ingresos, costes: row.costes, margen: row.margen, margenPct: row.margen_pct }))} />

      {deviations.facturacion_frente_a_avance.diferencia !== null ? (
        <p className="text-sm text-muted-foreground">
          <strong className="font-medium text-foreground">Facturación frente a avance:</strong> con el avance actual el trabajo hecho vale {money(deviations.facturacion_frente_a_avance.trabajo_hecho)} y se ha facturado {formatEurosExact(deviations.facturacion_frente_a_avance.facturado)}.{" "}
          {Number(deviations.facturacion_frente_a_avance.diferencia) > 0 ? `Hay ${formatEurosExact(deviations.facturacion_frente_a_avance.diferencia)} de trabajo hecho por reclamar.` : Number(deviations.facturacion_frente_a_avance.diferencia) < 0 ? `Se ha facturado ${formatEurosExact(Math.abs(Number(deviations.facturacion_frente_a_avance.diferencia)))} por delante del trabajo.` : "Va al día."}
        </p>
      ) : null}

      {progress.hitos.lista.length > 0 ? (
        <section className="grid gap-2" aria-label="Hitos">
          <h2 className="text-base font-semibold tracking-tight">Hitos</h2>
          <DataTable caption="Hitos del proyecto" columns={[{ label: "Hito" }, { label: "Fecha límite" }, { label: "Estado" }]}>
            {progress.hitos.lista.map((milestone) => (
              <tr key={milestone.id} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, th, "font-medium")}>
                  <OdooLink href={milestone.url_odoo}>{milestone.nombre}</OdooLink>
                </th>
                <td className={cell}>{milestone.fecha_limite ? formatDate(milestone.fecha_limite) : "—"}</td>
                <td className={cn(cell, milestone.vencido && "font-medium text-destructive")}>{milestone.cumplido ? `Cumplido${milestone.cumplido_el ? ` el ${formatDate(milestone.cumplido_el)}` : ""}` : milestone.vencido ? "Vencido sin cumplir" : "Pendiente"}</td>
              </tr>
            ))}
          </DataTable>
        </section>
      ) : null}

      {progress.tareas_vencidas.lista.length > 0 ? (
        <section className="grid gap-2" aria-label="Tareas vencidas">
          <h2 className="text-base font-semibold tracking-tight">Tareas vencidas</h2>
          <DataTable caption="Tareas abiertas con la fecha límite pasada, las más atrasadas primero" columns={[{ label: "Tarea" }, { label: "Retraso", right: true }, { label: "Horas asignadas", right: true }]}>
            {progress.tareas_vencidas.lista.map((task) => (
              <tr key={task.id} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, th, "font-medium")}>
                  <OdooLink href={task.url_odoo}>{task.nombre}</OdooLink>
                </th>
                <td className={cn(cell, "text-right")}>{task.dias_de_retraso} días</td>
                <td className={cn(cell, "text-right")}>{task.horas_asignadas === null ? "—" : `${formatDecimal(task.horas_asignadas)} h`}</td>
              </tr>
            ))}
          </DataTable>
          {progress.tareas_vencidas.total > progress.tareas_vencidas.lista.length ? <p className="text-[13px] text-muted-foreground">Se enseñan las {progress.tareas_vencidas.lista.length} más atrasadas de {progress.tareas_vencidas.total}.</p> : null}
        </section>
      ) : null}

      {detail.pedidos.length > 0 ? (
        <section className="grid gap-2" aria-label="Pedidos de venta">
          <h2 className="text-base font-semibold tracking-tight">Pedidos de venta vinculados</h2>
          <DataTable caption="Pedidos de venta confirmados del proyecto" columns={[{ label: "Pedido" }, { label: "Empresa" }, { label: "Fecha" }, { label: "Importe", right: true }, { label: "Facturado según el pedido", right: true }]}>
            {detail.pedidos.map((order) => (
              <tr key={order.id} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, th, "font-medium")}>
                  <OdooLink href={order.url_odoo}>{order.nombre}</OdooLink>
                </th>
                <td className={cell}>{order.empresa ?? "—"}</td>
                <td className={cell}>{order.fecha ? formatDate(order.fecha) : "—"}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(order.importe)}</td>
                <td className={cn(cell, "text-right")}>{order.facturado_segun_pedido === null ? "—" : formatEurosExact(order.facturado_segun_pedido)}</td>
              </tr>
            ))}
          </DataTable>
        </section>
      ) : null}

      {detail.compras_comprometidas.length > 0 ? (
        <section className="grid gap-2" aria-label="Compras comprometidas">
          <h2 className="text-base font-semibold tracking-tight">Compras comprometidas sin facturar</h2>
          <DataTable caption="Pedidos de compra confirmados repartidos al proyecto, por la parte aún sin facturar" columns={[{ label: "Pedido" }, { label: "Proveedor" }, { label: "Empresa" }, { label: "Pendiente", right: true }]}>
            {detail.compras_comprometidas.map((order) => (
              <tr key={order.id} className="border-b last:border-b-0">
                <th scope="row" className={cn(cell, th, "font-medium")}>
                  <OdooLink href={order.url_odoo}>{order.nombre}</OdooLink>
                </th>
                <td className={cell}>{order.proveedor ?? "—"}</td>
                <td className={cell}>{order.empresa ?? "—"}</td>
                <td className={cn(cell, "text-right")}>{formatEurosExact(order.pendiente)}</td>
              </tr>
            ))}
          </DataTable>
        </section>
      ) : null}

      <section className="grid gap-2 text-[13px] text-muted-foreground" aria-label="Cómo se calcula">
        <h2 className="text-base font-semibold tracking-tight text-foreground">Cómo se calcula</h2>
        <ul className="grid list-disc gap-1 pl-5">
          {[...deviations.notas, ...deviations.presupuesto.notas, ...deviations.hipotesis].map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <p>
          Umbrales de alerta: margen mínimo {formatPercent(floor)}, retraso de {progress.umbrales.retraso_dias} días y sobrecoste del {formatPercent(progress.umbrales.sobrecoste_pct)}
          {progress.umbrales.personalizados ? "" : " (valores iniciales, aún no fijados por la gerencia)"}.
        </p>
      </section>
    </div>
  );
}
