import type { Metadata } from "next";
import { Suspense } from "react";

import { CoverageTiles } from "@/components/bi-plus/coverage";
import { DataNeedsChart } from "@/components/bi-plus/data-needs-chart";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { DataTable } from "@/components/data-table/data-table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getControlCatalog } from "@/lib/bi-plus";
import { CONTROL_STATE_LABELS, DATA_NEED_LABELS } from "@/lib/bi-plus-labels";
import { attempt } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Centro de auditoría" };

async function Center() {
  const user = await getCurrentUser();
  const loaded = await attempt(getControlCatalog(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus" />;
  const { controles, familias, resumen, corte } = loaded.data;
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

      <Alert>
        <AlertTitle>Los controles todavía no se ejecutan</AlertTitle>
        <AlertDescription>
          Este es el catálogo de {resumen.total} controles de la auditoría contable. Se activarán por familias, empezando por integridad, pérdidas y
          ganancias, bancos, caja, clientes y proveedores. Mientras tanto ninguno figura como conforme: un control que no se ha ejecutado no aprueba nada.
        </AlertDescription>
      </Alert>

      <CoverageTiles
        label="Cobertura de la última revisión"
        counts={{ total: resumen.total, ejecutados: resumen.implementados, conformes: 0, incidencias: 0, revision: 0, sin_resultado: resumen.total }}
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
            { id: "nota", label: "Nota", kind: "text", hidden: true, empty: "—" },
          ]}
          rows={controles.map((control) => ({
            id: control.id,
            nombre: control.nombre,
            familia: names[control.familia] ?? control.familia,
            datos: DATA_NEED_LABELS[control.datos],
            estado: CONTROL_STATE_LABELS.no_disponible,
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
