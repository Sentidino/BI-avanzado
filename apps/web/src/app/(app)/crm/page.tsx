import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ForecastChart } from "@/components/crm/charts";
import { count, many, money, NOT_EVALUABLE, percent, Tile } from "@/components/crm/parts";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { noteReportView } from "@/lib/audit";
import { getCrmForecast, type CrmForecast } from "@/lib/crm";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Previsión de contratación" };

type Window = CrmForecast["ventanas"][number];

function WindowTiles({ window }: { window: Window }) {
  const t = window.total;
  const deficit = t.deficit !== null && Number(t.deficit) > 0;
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Tile label="Objetivo" value={money(t.objetivo)} note={!window.objetivo_comparable ? "Ventana que parte meses: sin reparto aprobado del objetivo." : t.objetivo === null ? "Sin objetivo de empresa para estos meses: se fija en Ajustes > Objetivos." : undefined} />
      <Tile label="Contratado" value={money(t.contratado)} note={t.cumplimiento === null ? undefined : `Cumplimiento ${percent(t.cumplimiento)}`} />
      <Tile label="Cartera ponderada" value={money(t.ponderado)} note={`${many(window.oportunidades, "oportunidad", "oportunidades")} con cierre en la ventana`} />
      <Tile label="Previsión total" value={money(t.prevision)} note="Contratado más cartera ponderada" />
      <Tile label="Cobertura" value={percent(t.cobertura)} tone={t.cobertura !== null && Number(t.cobertura) < 1 ? "warn" : undefined} />
      <Tile
        label={deficit ? "Déficit" : "Excedente"}
        value={deficit ? money(t.deficit) : t.excedente === null ? NOT_EVALUABLE : money(t.excedente)}
        tone={deficit ? "warn" : undefined}
      />
      <Tile label="Contratado sin oportunidad" value={money(window.contratado_sin_oportunidad)} note="Pedidos hechos directamente en Ventas" />
      <Tile
        label="Peso de las tres mayores"
        value={percent(window.concentracion.peso)}
        note={window.concentracion.operaciones.map((o) => o.nombre ?? `n.º ${o.id}`).join(" · ") || undefined}
      />
    </dl>
  );
}

function PeopleTable({ window }: { window: Window }) {
  if (window.comerciales.length === 0) return null;
  const columns = ["Objetivo", "Contratado", "Cumplimiento", "Cartera ponderada", "Previsión", "Cobertura", "Déficit"];
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[860px] text-sm">
        <caption className="sr-only">Previsión por comercial · {window.nombre}</caption>
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th scope="col" className="px-4 py-2.5 font-medium">Comercial</th>
            {columns.map((column) => (
              <th key={column} scope="col" className="px-4 py-2.5 text-right font-medium">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {window.comerciales.map((row) => (
            <tr key={row.comercial_id} className="border-b last:border-0">
              <th scope="row" className="px-4 py-2 text-left font-medium">{row.comercial}</th>
              {[money(row.objetivo), money(row.contratado), percent(row.cumplimiento), money(row.ponderado), money(row.prevision), percent(row.cobertura), money(row.deficit)].map((value, index) => (
                <td key={columns[index]} className={`tabular px-4 py-2 text-right ${value === NOT_EVALUABLE ? "text-muted-foreground" : ""}`}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

async function Forecast() {
  const user = await getCurrentUser();
  await noteReportView(user, "crm-prevision", {});
  const loaded = await attempt(getCrmForecast(user.tenantId));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/crm" />;
  const data = loaded.data;
  const outside = data.fuera_de_prevision;
  return (
    <div className="grid gap-10">
      <section aria-labelledby="de-un-vistazo" className="grid gap-3 rounded-xl border bg-card p-5 shadow-xs">
        <SectionTitle
          id="de-un-vistazo"
          title="Las cuatro ventanas de un vistazo"
          lead="Contratado y cartera ponderada apilados. El contorno discontinuo es el objetivo, solo donde hay uno comparable: sin él no se dibuja ninguna meta."
        />
        <ForecastChart
          windows={data.ventanas.map((w) => ({ nombre: w.nombre, contratado: w.total.contratado, ponderado: w.total.ponderado, objetivo: w.total.objetivo, cobertura: w.total.cobertura }))}
        />
      </section>
      {data.ventanas.map((window) => (
        <section key={window.id} aria-labelledby={`ventana-${window.id}`} className="grid gap-3">
          <SectionTitle id={`ventana-${window.id}`} title={window.nombre} lead={`Del ${formatDate(window.desde)} al ${formatDate(window.hasta)}.`} />
          <WindowTiles window={window} />
          <PeopleTable window={window} />
        </section>
      ))}
      <section aria-labelledby="fuera" className="grid gap-3">
        <SectionTitle
          id="fuera"
          title="Fuera de la previsión"
          lead="Oportunidades abiertas que no entran en ninguna ventana. No se trasladan solas al mes actual: hay que revisar su fecha o su importe en Odoo."
        />
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Tile label="Sin fecha de cierre" value={money(outside.sin_fecha?.importe)} note={many(outside.sin_fecha?.oportunidades ?? 0, "oportunidad", "oportunidades")} />
          <Tile label="Con la fecha de cierre vencida" value={money(outside.fecha_vencida?.importe)} note={many(outside.fecha_vencida?.oportunidades ?? 0, "oportunidad", "oportunidades")} />
          <Tile label="Oportunidades sin importe" value={count(outside.sin_importe?.oportunidades ?? 0)} />
        </dl>
      </section>
      <p className="max-w-[72ch] text-sm text-muted-foreground">
        Corte: {formatDate(data.corte)}. Ponderación: {data.metodo_probabilidad}. Contratado: pedidos confirmados por fecha de
        confirmación, sin IVA. Los objetivos se fijan en <Link href="/ajustes/objetivos" className="underline underline-offset-4">Ajustes &gt; Objetivos</Link>.
      </p>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Previsión de contratación" lead="¿Llegaremos al objetivo con lo que hay en cartera? Contratado, cartera ponderada por la probabilidad de Odoo y lo que falta." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Forecast />
      </Suspense>
    </div>
  );
}
