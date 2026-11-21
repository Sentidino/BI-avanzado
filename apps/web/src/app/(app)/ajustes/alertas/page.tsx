import { BellRing, CircleCheck, CircleSlash } from "lucide-react";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { alertStatuses, FORECAST_SOURCES } from "@/lib/alerts";
import { formatValue, type Unit } from "@/lib/format";
import { PRESETS } from "@/lib/periods";
import { getCatalog } from "@/lib/reports/catalog";
import { requireRole } from "@/lib/session";

import { removeAlert, toggleAlert } from "./actions";
import { AlertForm } from "./form";

export const metadata: Metadata = { title: "Avisos" };

const CATEGORY_LABELS: Record<string, string> = {
  resultados: "Resultados",
  tesoreria: "Tesorería",
  circulante: "Circulante",
  ventas: "Ventas",
  compras: "Compras",
  comercial: "Comercial",
};

async function Alerts() {
  const user = await requireRole("cliente_admin");
  const [statuses, catalog] = await Promise.all([alertStatuses(user.tenantId), getCatalog(user.tenantId)]);
  const categories = [...new Set(catalog.metricas.map((metric) => metric.categoria))];
  const groups = [
    { label: "Previsiones", options: Object.entries(FORECAST_SOURCES).map(([id, nombre]) => ({ id, nombre })) },
    ...categories.map((category) => ({
      label: CATEGORY_LABELS[category] ?? category,
      options: catalog.metricas.filter((metric) => metric.categoria === category).map((metric) => ({ id: metric.id, nombre: metric.nombre })),
    })),
  ];
  return (
    <>
      <section aria-labelledby="nuevo" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="nuevo" className="text-base font-semibold tracking-tight">Nuevo aviso</h2>
        <p className="mt-1 mb-4 max-w-[72ch] text-sm text-muted-foreground">
          Elige una cifra y un umbral. Cuando se cumpla, el aviso aparece arriba del Resumen para todos los que pueden ver esa cifra.
        </p>
        <AlertForm groups={groups} />
      </section>
      {statuses.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Todavía no hay ningún aviso.</p>
      ) : (
        <ul className="grid gap-3">
          {statuses.map((alert) => {
            const Icon = !alert.activa ? CircleSlash : alert.disparada ? BellRing : CircleCheck;
            return (
              <li key={alert.id} className="flex flex-wrap items-start justify-between gap-4 rounded-xl border bg-card p-5">
                <div className="flex min-w-0 gap-3">
                  <Icon aria-hidden className={alert.disparada ? "mt-0.5 size-5 shrink-0 text-destructive" : "mt-0.5 size-5 shrink-0 text-muted-foreground"} />
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold tracking-tight">{alert.nombre}</h2>
                    <p className="mt-0.5 text-sm text-muted-foreground">
                      {alert.metricaNombre} {alert.condicion === "menor" ? "por debajo de" : "por encima de"}{" "}
                      <span className="tabular font-medium text-foreground">{formatValue(alert.umbral, alert.unidad as Unit)}</span>
                      {alert.metrica.startsWith("prevision:") ? "" : ` · ${PRESETS.find((preset) => preset.id === alert.periodo)?.label.toLowerCase()}`}
                    </p>
                    <p className="mt-1.5 text-sm">
                      {!alert.activa ? (
                        <span className="text-muted-foreground">En pausa.</span>
                      ) : alert.motivo ? (
                        <span className="text-muted-foreground">No se ha podido comprobar: {alert.motivo}</span>
                      ) : (
                        <>
                          Ahora: <span className="tabular font-semibold">{formatValue(alert.valor, alert.unidad as Unit)}</span>.{" "}
                          {alert.disparada ? <strong className="font-semibold text-destructive">Se cumple.</strong> : <span className="text-muted-foreground">No se cumple.</span>}
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <form action={toggleAlert}>
                    <input type="hidden" name="id" value={alert.id} />
                    <input type="hidden" name="activa" value={alert.activa ? "no" : "si"} />
                    <Button type="submit" size="sm" variant="outline">
                      {alert.activa ? "Pausar" : "Reanudar"}
                    </Button>
                  </form>
                  <form action={removeAlert}>
                    <input type="hidden" name="id" value={alert.id} />
                    <Button type="submit" size="sm" variant="ghost" className="text-destructive hover:text-destructive">
                      Borrar
                    </Button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Avisos</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Umbrales que quieres vigilar. Se comprueban con los datos de la última sincronización cada vez que alguien abre el
          Resumen; no se envían por correo.
        </p>
      </header>
      <Suspense fallback={<div className="h-80 animate-pulse rounded-xl bg-muted" />}>
        <Alerts />
      </Suspense>
    </div>
  );
}
