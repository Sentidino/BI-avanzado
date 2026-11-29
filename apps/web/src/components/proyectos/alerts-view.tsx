import Link from "next/link";

import { DashboardError } from "@/components/dashboard/states";
import { OdooLink, Tile } from "@/components/proyectos/parts";
import { SeverityBadge } from "@/components/proyectos/severity-badge";
import { attempt } from "@/lib/engine";
import { formatDate, formatPercent } from "@/lib/format";
import { getProjectAlerts } from "@/lib/projects";
import { getCurrentUser } from "@/lib/session";

export async function AlertsContent() {
  const user = await getCurrentUser();
  const loaded = await attempt(getProjectAlerts(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/proyectos/alertas" />;
  const data = loaded.data;
  const limits = data.umbrales;
  return (
    <div className="grid min-w-0 gap-6 [&>*]:min-w-0">
      <dl aria-label="Resumen de alertas" className="grid gap-3 sm:grid-cols-3">
        <Tile label="Críticas" value={String(data.resumen.critica)} tone={data.resumen.critica > 0 ? "bad" : undefined} detail="Superan el doble del umbral o el margen es negativo" />
        <Tile label="Avisos" value={String(data.resumen.aviso)} detail="Superan el umbral" />
        <Tile label="Informativas" value={String(data.resumen.info)} detail="Falta algún dato o las medidas no coinciden" />
      </dl>
      <p className="text-[13px] text-muted-foreground">
        Umbrales vigentes: margen mínimo {formatPercent(limits.margen_minimo_pct)}, retraso de {limits.retraso_dias} días y sobrecoste del {formatPercent(limits.sobrecoste_pct)}
        {limits.personalizados ? `, fijados el ${limits.actualizado ? formatDate(limits.actualizado.slice(0, 10)) : "—"}` : " (valores iniciales, aún no fijados por la gerencia)"}. Cálculo a {formatDate(data.hoy)}.
      </p>
      {data.proyectos.length === 0 ? (
        <p className="text-sm text-muted-foreground">Ningún proyecto tiene alertas.</p>
      ) : (
        <ul className="grid gap-4">
          {data.proyectos.map((project) => (
            <li key={project.proyecto_id} className="rounded-xl border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <SeverityBadge severity={project.gravedad} />
                <h2 className="text-base font-semibold tracking-tight">
                  <Link href={`/proyectos/${project.proyecto_id}`} className="underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                    {project.proyecto}
                  </Link>
                </h2>
                <span className="text-[13px] text-muted-foreground">
                  {[project.cliente, project.responsable ? `responsable ${project.responsable}` : null].filter(Boolean).join(" · ")}
                </span>
                <span className="text-[13px]">
                  <OdooLink href={project.url_odoo}>Odoo</OdooLink>
                </span>
              </div>
              <ul className="mt-3 grid gap-2">
                {project.alertas.map((alert) => (
                  <li key={alert.codigo} className="flex flex-wrap items-start gap-x-3 gap-y-1 text-sm">
                    <SeverityBadge severity={alert.gravedad} />
                    <div className="min-w-0">
                      <p className="font-medium">{alert.titulo}</p>
                      <p className="text-muted-foreground">{alert.detalle}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
