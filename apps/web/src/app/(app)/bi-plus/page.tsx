import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CoverageTiles } from "@/components/bi-plus/coverage";
import { DataNeedsChart } from "@/components/bi-plus/data-needs-chart";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { DataTable } from "@/components/data-table/data-table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { RunAuditButton } from "@/components/bi-plus/run-audit-button";
import { getControlCatalog, getLatestRun } from "@/lib/bi-plus";
import { CONTROL_STATE_LABELS, DATA_NEED_LABELS, type ControlState } from "@/lib/bi-plus-labels";
import { attempt } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Centro de auditoría" };

/**
 * «Ejecutar la revisión» es una acción de servidor de esta página: con 5 millones de apuntes los
 * controles tardan unos 50 s (docs/bi-plus/17-rendimiento.md), por encima del límite por defecto.
 */
export const maxDuration = 300;

async function Center() {
  const user = await getCurrentUser();
  const loaded = await attempt(Promise.all([getControlCatalog(user.tenantId), getLatestRun(user.tenantId)]));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus" />;
  const [{ controles, familias, resumen, corte }, { ejecucion, hallazgos }] = loaded.data;
  const results = Object.fromEntries((ejecucion?.resultados ?? []).map((result) => [result.regla, result]));
  const stateOf = (id: string, implemented: string): ControlState => results[id]?.estado ?? (implemented === "implementado" ? "no_probado" : "no_disponible");
  const detail = (id: string) => {
    const result = results[id];
    if (!result) return null;
    return result.motivo ?? `${result.evaluados} de ${result.poblacion} evaluados, ${result.excepciones} con excepción`;
  };
  const canRun = hasRole(user.role, "cliente_admin");
  const names = Object.fromEntries(familias.map((family) => [family.id, family.nombre]));
  return (
    <div className="grid min-w-0 gap-8 [&>*]:min-w-0">
      <p className="text-[13px] text-muted-foreground">
        {corte.fin
          ? `Corte de datos: sincronización n.º ${corte.sincronizacion_id} del ${formatDateTime(corte.fin)}. `
          : "Todavía no se ha sincronizado con Odoo: no hay corte de datos que revisar. "}
        {corte.fin ? (
          corte.cuadre_correcto ? (
            "El último cuadre con Odoo fue correcto."
          ) : (
            <strong className="font-medium text-destructive">El último cuadre con Odoo tiene diferencias: ningún control podrá concluir hasta resolverlas.</strong>
          )
        ) : null}
      </p>

      {ejecucion ? (
        <p className="text-[13px] text-muted-foreground">
          Última revisión: {formatDateTime(ejecucion.finalizado ?? ejecucion.iniciado)}, {ejecucion.sincronizacion_id === null ? "sobre una copia de Odoo que ya no existe (vuelve a ejecutarla)" : `sobre la sincronización n.º ${ejecucion.sincronizacion_id}`}. Con las reglas{" "}
          {ejecucion.version_reglas}.
        </p>
      ) : (
        <Alert>
          <AlertTitle>Todavía no se ha ejecutado ninguna revisión</AlertTitle>
          <AlertDescription>
            Hay {resumen.implementados} de {resumen.total} controles implementados (integridad contable). Mientras no se ejecuten, ninguno figura como conforme: un control que no
            se ha ejecutado no aprueba nada.
          </AlertDescription>
        </Alert>
      )}

      {hallazgos.pendientes > 0 ? (
        <p className="text-sm">
          <Link href="/bi-plus/hallazgos" className="font-medium underline underline-offset-4">
            {hallazgos.pendientes} {hallazgos.pendientes === 1 ? "hallazgo pendiente" : "hallazgos pendientes"}
          </Link>
          {hallazgos.vencidos > 0 ? <strong className="font-medium text-destructive"> · {hallazgos.vencidos} {hallazgos.vencidos === 1 ? "vencido" : "vencidos"}</strong> : null}
          {hallazgos.sin_responsable > 0 ? <span className="text-muted-foreground"> · {hallazgos.sin_responsable} sin responsable</span> : null}
        </p>
      ) : null}

      {canRun ? <RunAuditButton disabled={corte.sincronizacion_id === null} reason="Sincroniza con Odoo antes de ejecutar la revisión." /> : null}

      <CoverageTiles
        label="Cobertura de la última revisión"
        counts={
          ejecucion
            ? ejecucion.cobertura
            : {
                total: resumen.total,
                ejecutados: 0,
                conformes: 0,
                incidencias: 0,
                revision: 0,
                sin_resultado: resumen.total,
              }
        }
      />

      <DataNeedsChart families={familias} />

      <section aria-labelledby="catalogo" className="grid gap-3">
        <SectionTitle
          id="catalogo"
          title="Catálogo de controles"
          lead="Cada control conserva su identificador de la especificación. «Datos» dice qué hace falta para ejecutarlo; la nota, cualquier límite."
        />
        <DataTable
          caption="Catálogo de controles de la auditoría contable"
          rowKey="id"
          search="Busca por identificador o nombre"
          exportName="controles-de-auditoria"
          pageSize={20}
          columns={[
            { id: "id", label: "Control", kind: "text", hideable: false },
            { id: "nombre", label: "Prueba", kind: "text" },
            { id: "familia", label: "Familia", kind: "text" },
            { id: "datos", label: "Datos", kind: "text" },
            { id: "estado", label: "Estado", kind: "text" },
            {
              id: "detalle",
              label: "Última revisión",
              kind: "text",
              empty: "—",
            },
            {
              id: "nota",
              label: "Nota",
              kind: "text",
              hidden: true,
              empty: "—",
            },
          ]}
          rows={controles.map((control) => ({
            id: control.id,
            nombre: control.nombre,
            familia: names[control.familia] ?? control.familia,
            datos: DATA_NEED_LABELS[control.datos],
            estado: CONTROL_STATE_LABELS[stateOf(control.id, control.estado)],
            detalle: detail(control.id),
            nota: control.nota ?? null,
          }))}
        />
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Centro de auditoría"
        lead="Controles contables sobre la copia de Odoo: qué se ha revisado, con qué cobertura y qué hay que atender. Nada se escribe en Odoo."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Center />
      </Suspense>
    </div>
  );
}
