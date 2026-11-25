import { FlaskConical } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ControlStateBadge, DataNeedBadge, NatureBadge, SeverityBadge } from "@/components/bi-plus/badges";
import { CoverageTiles } from "@/components/bi-plus/coverage";
import { FindingDetail } from "@/components/bi-plus/finding-detail";
import { LAB_ACTIONS, LAB_COVERAGE, LAB_FINDINGS, LAB_TAX } from "@/components/bi-plus/lab-fixtures";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { DataTable } from "@/components/data-table/data-table";
import { labEnabled } from "@/lib/bi-plus-lab";
import { CONFIDENCE_LABELS, CONTROL_STATES, DATA_NEEDS, FINDING_STATUS_LABELS, NATURE_LABELS, NATURES, SEVERITIES, SEVERITY_LABELS } from "@/lib/bi-plus-labels";
import { attempt } from "@/lib/engine";
import { requireModuleData } from "@/lib/scope";

export const metadata: Metadata = { title: "Laboratorio de Sentidiño BI+" };

/**
 * Laboratorio de diseño (documento 02): las pantallas de BI+ con datos de ejemplo, para revisarlas
 * antes de que el motor las alimente. Se decide al compilar: en producción, o sin BI_PLUS_LAB=1,
 * la página es un 404 estático.
 */
export default function Page() {
  if (!labEnabled()) notFound();
  return (
    <div className="grid gap-8 [&>*]:min-w-0">
      <div role="note" className="sticky top-0 z-10 -mx-1 flex items-center gap-2 rounded-lg border border-status-warning/60 bg-status-warning/15 px-3 py-2 text-sm font-medium">
        <FlaskConical aria-hidden className="size-4 shrink-0" />
        Prototipo con datos de ejemplo. No son de ningún cliente y esta página no existe en producción.
      </div>

      <PageHeader title="Laboratorio de Sentidiño BI+" lead="Las piezas del Centro de auditoría y de los hallazgos, con los casos ficticios de la especificación." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Lab />
      </Suspense>
    </div>
  );
}

/** Los mismos permisos que el resto de BI+: sin el módulo, ni los ejemplos. */
async function Lab() {
  const allowed = await attempt(requireModuleData("bi_plus"));
  if (!allowed.ok) return <DashboardError message={allowed.error} retryHref="/bi-plus/laboratorio" />;
  return (
    <div className="grid gap-8 [&>*]:min-w-0">

      <section aria-labelledby="etiquetas" className="grid gap-3">
        <SectionTitle id="etiquetas" title="Etiquetas" lead="Icono y texto siempre juntos: el color solo refuerza." />
        <div className="grid gap-2 rounded-xl border bg-card p-5">
          <div className="flex flex-wrap gap-2">{CONTROL_STATES.map((state) => <ControlStateBadge key={state} state={state} />)}</div>
          <div className="flex flex-wrap gap-2">{SEVERITIES.map((severity) => <SeverityBadge key={severity} severity={severity} />)}</div>
          <div className="flex flex-wrap gap-2">{NATURES.map((nature) => <NatureBadge key={nature} nature={nature} />)}</div>
          <div className="flex flex-wrap gap-2">{DATA_NEEDS.map((need) => <DataNeedBadge key={need} need={need} />)}</div>
        </div>
      </section>

      <section aria-labelledby="cobertura" className="grid gap-3">
        <SectionTitle id="cobertura" title="Centro de auditoría tras una ejecución" lead="La cobertura va primero: sin ella, «conformes» no significa nada." />
        <CoverageTiles label="Cobertura de ejemplo" counts={LAB_COVERAGE} />
      </section>

      <section aria-labelledby="hallazgos" className="grid gap-3">
        <SectionTitle id="hallazgos" title="Hallazgos" lead="Importe observado e impacto confirmado por separado. Los importes pueden solaparse: la tabla no los suma." />
        <DataTable
          caption="Hallazgos de ejemplo"
          rowKey="id"
          search="Busca por regla o título"
          columns={[
            { id: "regla", label: "Regla", kind: "text", hideable: false },
            { id: "titulo", label: "Hallazgo", kind: "text" },
            { id: "naturaleza", label: "Naturaleza", kind: "text" },
            { id: "severidad", label: "Severidad", kind: "text" },
            { id: "confianza", label: "Confianza", kind: "text" },
            { id: "observado", label: "Importe observado", kind: "money" },
            { id: "confirmado", label: "Impacto confirmado", kind: "money", empty: "Pendiente" },
            { id: "estado", label: "Estado", kind: "text" },
            { id: "responsable", label: "Responsable", kind: "text", empty: "Sin asignar" },
            { id: "vence", label: "Vence", kind: "date", empty: "Sin fecha", hidden: true },
          ]}
          rows={LAB_FINDINGS.map((finding) => ({
            id: finding.id,
            regla: finding.regla,
            titulo: finding.titulo,
            naturaleza: NATURE_LABELS[finding.naturaleza],
            severidad: SEVERITY_LABELS[finding.severidad],
            confianza: CONFIDENCE_LABELS[finding.confianza],
            observado: finding.importeObservado,
            confirmado: finding.impactoConfirmado,
            estado: FINDING_STATUS_LABELS[finding.estado],
            responsable: finding.responsable,
            vence: finding.vence,
          }))}
        />
      </section>

      <section aria-labelledby="ficha" className="grid gap-3">
        <SectionTitle id="ficha" title="Ficha de un hallazgo" lead="Hechos, alternativas, evidencia, impacto por estado financiero, propuesta, prueba de cierre y cronología." />
        <FindingDetail finding={LAB_FINDINGS[0]!} />
      </section>

      <section aria-labelledby="plan" className="grid gap-3">
        <SectionTitle id="plan" title="Plan de mejora" lead="Cada acción con responsable, plazo y cómo se verifica. Los beneficios no se suman si comparten base." />
        <DataTable
          caption="Plan de mejora de ejemplo"
          rowKey="accion"
          columns={[
            { id: "accion", label: "Acción", kind: "text", hideable: false },
            { id: "responsable", label: "Responsable", kind: "text" },
            { id: "plazo", label: "Plazo", kind: "date" },
            { id: "beneficio", label: "Beneficio estimado", kind: "money", empty: "Sin efecto en resultado" },
            { id: "estado", label: "Estado", kind: "text" },
            { id: "verificacion", label: "Verificación", kind: "text" },
          ]}
          rows={LAB_ACTIONS}
        />
      </section>

      <section aria-labelledby="fiscal" className="grid gap-3">
        <SectionTitle id="fiscal" title="Fiscalidad preventiva" lead="Matriz por obligación. Sin fuente oficial vigente y revisada, nada se da por aplicable ni cumplido." />
        <DataTable
          caption="Obligaciones fiscales de ejemplo"
          rowKey="obligacion"
          columns={[
            { id: "obligacion", label: "Obligación", kind: "text", hideable: false },
            { id: "periodo", label: "Periodo", kind: "text" },
            { id: "aplicable", label: "Aplicable", kind: "text" },
            { id: "conciliacion", label: "Conciliación", kind: "text" },
            { id: "fuente", label: "Fuente", kind: "text" },
          ]}
          rows={LAB_TAX}
        />
      </section>
    </div>
  );
}
