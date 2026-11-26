import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { CloneForm, RevisionForm } from "@/components/bi-plus/scenario-forms";
import { StatementTable, type StatementRow } from "@/components/bi-plus/statement-table";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getScenario, listScenarioVersions } from "@/lib/bi-plus";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Escenario" };

const PYG: [string, string, boolean?][] = [
  ["ventas", "Ventas"],
  ["otros_ingresos", "Otros ingresos"],
  ["coste_ventas", "Coste de ventas"],
  ["margen_bruto", "Margen bruto", true],
  ["personal", "Gastos de personal"],
  ["otros_gastos", "Otros gastos de explotación"],
  ["ebitda", "EBITDA", true],
  ["amortizaciones", "Amortizaciones"],
  ["ebit", "EBIT", true],
  ["financiero", "Resultado financiero"],
  ["bai", "Resultado antes de impuestos", true],
  ["impuestos", "Impuesto (supuesto)"],
  ["resultado", "Resultado del periodo", true],
];
const BALANCE: [string, string, boolean?][] = [
  ["tesoreria", "Caja y bancos"],
  ["clientes", "Clientes"],
  ["existencias", "Existencias"],
  ["otros_activo_corriente", "Otro activo corriente"],
  ["activo_no_corriente", "Activo no corriente"],
  ["total_activo", "Total activo", true],
  ["proveedores", "Proveedores"],
  ["pasivo_corriente", "Otro pasivo corriente"],
  ["deuda_corto_plazo", "Deuda a corto plazo"],
  ["pasivo_no_corriente", "Pasivo no corriente"],
  ["patrimonio_neto", "Patrimonio neto"],
  ["total_pasivo_pn", "Total pasivo y patrimonio neto", true],
];
const CASH: [string, string, boolean?][] = [
  ["caja_inicial", "Caja inicial"],
  ["cobros", "Cobros de clientes"],
  ["pagos_proveedores", "Pagos a proveedores"],
  ["pagos_personal", "Pagos de personal"],
  ["resultado_financiero", "Resultado financiero"],
  ["impuestos", "Impuestos pagados"],
  ["flujo", "Flujo del periodo", true],
  ["caja_final", "Caja final", true],
];

const rows = (spec: [string, string, boolean?][], data: Record<string, string[]>): StatementRow[] =>
  spec.map(([id, label, strong]) => ({ id, label, values: data[id] ?? [], ...(strong ? { strong } : {}) }));

async function Scenario({ params, search }: { params: Promise<{ id: string }>; search: Promise<{ version?: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const wanted = Number((await search).version);
  const version = Number.isInteger(wanted) && wanted > 0 ? wanted : undefined;
  const user = await getCurrentUser();
  const [loaded, versions] = await Promise.all([attempt(getScenario(user.tenantId, id, version)), attempt(listScenarioVersions(user.tenantId, id))]);
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/escenarios" />;
  const data = loaded.data;
  const canEdit = can(user.role, "escenarios.crear");
  const defaults = Object.fromEntries(Object.entries(data.supuestos).map(([key, value]) => [key, typeof value === "string" || typeof value === "number" ? value : undefined]));
  const r = data.resultados;
  return (
    <div className="grid gap-8">
      <Alert>
        <AlertTitle>{data.etiqueta}</AlertTitle>
        <AlertDescription>
          Base «{data.base.nombre}» congelada a {formatDate(data.base.corte)}, versión {data.version.numero}, calculada el {formatDate(data.version.calculado)}. Huella de las entradas {data.version.hash_inputs.slice(0, 12)}, modelo {data.version.modelo_version}.
        </AlertDescription>
      </Alert>
      {!data.version.es_ultima ? (
        <Alert>
          <AlertTitle>Estás viendo una versión anterior</AlertTitle>
          <AlertDescription>
            Es la versión {data.version.numero} de {data.version.total}. Las versiones publicadas no se modifican.{" "}
            <Link href={`/bi-plus/escenarios/${data.id}`} className="font-medium underline underline-offset-4">
              Ver la última
            </Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {data.datos_posteriores ? (
        <Alert>
          <AlertTitle>Hay datos posteriores a la base</AlertTitle>
          <AlertDescription>El libro tiene apuntes publicados después de la fecha de corte. Este escenario no los incluye; para tenerlos, congela una base nueva.</AlertDescription>
        </Alert>
      ) : null}
      {r.alertas.length > 0 ? (
        <Alert>
          <AlertTitle>Alertas</AlertTitle>
          <AlertDescription>
            <ul className="mt-1 grid gap-1">
              {r.alertas.map((alert) => (
                <li key={alert.codigo}>{alert.texto}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        {[
          ["EBITDA del horizonte", r.metricas.ebitda_horizonte],
          ["Resultado del horizonte", r.metricas.resultado_horizonte],
          ["Flujo de caja del horizonte", r.metricas.flujo_horizonte],
          [`Caja mínima (${r.metricas.mes_caja_minima})`, r.metricas.caja_minima],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border bg-card p-4">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-xl font-semibold tabular-nums">{formatEurosExact(value ?? "0")}</dd>
          </div>
        ))}
      </dl>

      <section aria-labelledby="anual" className="grid gap-4">
        <SectionTitle id="anual" title="Vista anual" lead="Flujos sumados y saldos al cierre de cada bloque de 12 meses (el último puede ser más corto)." />
        <StatementTable caption="Cuenta de resultados anual" periods={r.anual.periodos} rows={rows(PYG, r.anual.pyg)} />
        <StatementTable caption="Balance al cierre de cada periodo" periods={r.anual.periodos} rows={rows(BALANCE, r.anual.balance)} />
        <StatementTable caption="Flujo de caja anual" periods={r.anual.periodos} rows={rows(CASH, r.anual.caja)} />
      </section>

      <section aria-labelledby="mensual" className="grid gap-4">
        <SectionTitle id="mensual" title="Vista mensual" />
        <StatementTable caption="Cuenta de resultados mensual" periods={r.meses} rows={rows(PYG, r.pyg)} />
        <StatementTable caption="Balance mensual" periods={r.meses} rows={rows(BALANCE, r.balance)} />
        <StatementTable caption="Flujo de caja mensual" periods={r.meses} rows={rows(CASH, r.caja)} />
        <p className="text-[13px] text-muted-foreground">
          Cuadre: diferencia máxima del balance {formatEurosExact(r.cuadre.balance_diferencia_maxima)} y entre la caja directa y la indirecta {formatEurosExact(r.cuadre.caja_directa_indirecta_diferencia_maxima)}.
        </p>
      </section>

      <section aria-labelledby="versiones" className="grid gap-3">
        <SectionTitle id="versiones" title="Versiones" lead="Cada revisión de los supuestos es una versión nueva, con su motivo y su huella. Puedes ver cualquiera o compararlas." />
        {versions.ok ? (
          <ul className="grid gap-2">
            {versions.data.versiones.map((item) => (
              <li key={item.numero} className="rounded-xl border bg-card p-4 text-[13px]">
                <Link href={`/bi-plus/escenarios/${data.id}?version=${item.numero}`} className="font-medium underline underline-offset-4">
                  Versión {item.numero}
                </Link>
                <span className="ml-2 text-muted-foreground">
                  {formatDate(item.calculado)} · {item.horizonte} meses · huella {item.hash_inputs.slice(0, 12)}
                  {item.motivo ? ` · ${item.motivo}` : " · versión inicial"}
                </span>
                {item.numero !== data.version.numero ? (
                  <Link href={`/bi-plus/escenarios/comparar?ref=${data.id}:${data.version.numero}&ref=${data.id}:${item.numero}`} className="ml-3 underline underline-offset-4">
                    Comparar con la {data.version.numero}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted-foreground">No se han podido cargar las versiones: {versions.error}</p>
        )}
      </section>

      {canEdit ? (
        <section aria-labelledby="revisar" className="grid gap-4 rounded-xl border bg-card p-5">
          <SectionTitle id="revisar" title="Revisar los supuestos" lead={`Parte de los supuestos de la versión ${data.version.numero}. Calcular crea una versión nueva: la actual no se modifica. Si dejas los mismos supuestos, no se crea nada.`} />
          <RevisionForm id={data.id} defaults={defaults} />
          <CloneForm id={data.id} version={data.version.numero} />
        </section>
      ) : null}

      <section aria-labelledby="supuestos" className="grid gap-3">
        <SectionTitle id="supuestos" title="Ficha de supuestos" lead={`Ritmo de partida: ventas de ${formatEurosExact(r.ritmo_base.ventas_mensuales)} al mes y margen bruto del ${r.ritmo_base.margen_bruto_pct} % (media de ${r.ritmo_base.meses.join(", ")}).`} />
        <ul className="grid gap-2">
          {r.supuestos.map((item) => (
            <li key={item.campo} className="rounded-xl border bg-card p-4 text-[13px]">
              <p className="font-medium">
                {item.campo}: <span className="tabular-nums">{item.valor ?? "sin valor"}</span> {item.unidad} <span className="text-muted-foreground">· origen: {item.origen}</span>
              </p>
              <p className="mt-1 text-muted-foreground">{item.nota}</p>
            </li>
          ))}
        </ul>
        <ul className="grid gap-1 text-[13px] text-muted-foreground">
          {data.limitaciones.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ version?: string }> }) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Escenario" lead="Cuenta de resultados, balance y caja proyectados sobre una base real congelada." />
      <Link href="/bi-plus/escenarios" className="text-sm underline underline-offset-4">
        Volver a los escenarios
      </Link>
      <Suspense fallback={<DashboardSkeleton />}>
        <Scenario params={params} search={searchParams} />
      </Suspense>
    </div>
  );
}
