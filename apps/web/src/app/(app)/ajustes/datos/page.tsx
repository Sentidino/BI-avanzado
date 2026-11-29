import type { Metadata } from "next";
import { Suspense } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EngineError } from "@/lib/engine";
import {
  formatAmount,
  formatDateTime,
  formatDuration,
  formatInteger,
  formatMonth,
} from "@/lib/format";
import { requireRole } from "@/lib/session";
import { getSyncStatus, type SyncRun, type SyncStatus } from "@/lib/sync";

import { setSyncInterval } from "./actions";
import { ResetForm } from "./reset-form";
import { SyncPanel } from "./sync-panel";

export const metadata: Metadata = { title: "Datos" };

/** Cada tramo de sincronización pide al motor 40 s de trabajo. */
export const maxDuration = 60;

const MODEL_STATUS: Record<
  string,
  { label: string; tone: "ok" | "muted" | "bad" | "busy" }
> = {
  al_dia: { label: "Al día", tone: "ok" },
  pendiente: { label: "Pendiente", tone: "muted" },
  cargando: { label: "Copiando", tone: "busy" },
  borrados: { label: "Comprobando borrados", tone: "busy" },
  no_instalado: { label: "No instalado en Odoo", tone: "muted" },
  sin_permiso: { label: "Sin permiso", tone: "bad" },
  error: { label: "Error", tone: "bad" },
};

const RUN_STATUS: Record<
  SyncRun["status"],
  { label: string; tone: "ok" | "bad" | "busy" | "warn" }
> = {
  correcta: { label: "Correcta", tone: "ok" },
  con_avisos: { label: "Con avisos", tone: "warn" },
  error: { label: "Error", tone: "bad" },
  en_curso: { label: "En curso", tone: "busy" },
};

const INTERVALS = [
  { hours: 1, label: "Cada hora" },
  { hours: 6, label: "Cada 6 horas" },
  { hours: 12, label: "Cada 12 horas" },
  { hours: 24, label: "Una vez al día" },
];

function Dot({ tone }: { tone: string }) {
  const color =
    tone === "ok"
      ? "bg-success"
      : tone === "bad"
        ? "bg-destructive"
        : tone === "busy"
          ? "bg-primary"
          : tone === "warn"
            ? "bg-amber-500"
            : "bg-muted-foreground/40";
  return (
    <span aria-hidden className={`size-2 shrink-0 rounded-full ${color}`} />
  );
}

function Summary({ status }: { status: SyncStatus }) {
  const last = status.runs.find((run) => run.status !== "en_curso");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Sincronización</CardTitle>
        <CardDescription>
          {status.last_success_at
            ? `Última sincronización completa: ${formatDateTime(status.last_success_at)}.`
            : "Todavía no se ha completado ninguna sincronización."}
          {last && last.status === "error" ? " El último intento falló." : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <SyncPanel
          canSync={status.has_connection}
          pending={status.running}
          initialProgress={
            status.current
              ? {
                  stage: status.current.stage_label,
                  detail: status.current.progress,
                }
              : null
          }
        />
        <form
          action={setSyncInterval}
          className="flex flex-wrap items-end gap-3 border-t pt-4"
        >
          <div className="grid gap-1.5">
            <label htmlFor="interval_hours" className="text-sm font-medium">
              Frecuencia automática
            </label>
            <select
              id="interval_hours"
              name="interval_hours"
              defaultValue={status.interval_hours}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            >
              {INTERVALS.map((option) => (
                <option key={option.hours} value={option.hours}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="outline">
            Guardar frecuencia
          </Button>
          <p className="basis-full text-sm text-muted-foreground">
            La tarea programada se lanza una vez al día, de madrugada. Con el
            plan actual de Vercel no puede ser más frecuente; entre medias, usa
            «Sincronizar ahora».
          </p>
        </form>
      </CardContent>
    </Card>
  );
}

function Reconciliation({ status }: { status: SyncStatus }) {
  const { reconciliation } = status;
  if (reconciliation.checked_periods === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Cuadre con Odoo</CardTitle>
          <CardDescription>
            Tras cada sincronización se compara el balance de sumas y saldos con
            el de Odoo. Aún no hay ninguna comprobación.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3">
          Cuadre con Odoo
          {status.reliable ? (
            <Badge variant="secondary">
              <Dot tone="ok" />
              Cuadra al céntimo
            </Badge>
          ) : (
            <Badge variant="destructive">No cuadra</Badge>
          )}
        </CardTitle>
        <CardDescription>
          {formatInteger(reconciliation.checked_periods)} periodos comprobados
          (empresa y mes), cuenta a cuenta
          {reconciliation.checked_at
            ? `, el ${formatDateTime(reconciliation.checked_at)}`
            : ""}
          .
        </CardDescription>
      </CardHeader>
      {status.reliable ? null : (
        <CardContent className="grid gap-4">
          <Alert variant="destructive" role="alert">
            <AlertTitle>
              {formatInteger(reconciliation.failed_periods)} periodo(s) no
              coinciden con Odoo
            </AlertTitle>
            <AlertDescription>
              Las cifras de esos periodos no son fiables hasta resolverlo. Lo
              más habitual es que alguien haya contabilizado mientras se
              sincronizaba: vuelve a sincronizar. Si persiste, avisa a
              Sentidiño.
            </AlertDescription>
          </Alert>
          <div className="overflow-x-auto">
            <table className="tabular w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-4 font-medium">Periodo</th>
                  <th className="py-2 pr-4 font-medium">Empresa</th>
                  <th className="py-2 pr-4 text-right font-medium">
                    Debe en Odoo
                  </th>
                  <th className="py-2 pr-4 text-right font-medium">
                    Debe en la app
                  </th>
                  <th className="py-2 pr-4 text-right font-medium">
                    Haber en Odoo
                  </th>
                  <th className="py-2 pr-4 text-right font-medium">
                    Haber en la app
                  </th>
                  <th className="py-2 text-right font-medium">Cuentas</th>
                </tr>
              </thead>
              <tbody>
                {reconciliation.mismatches.map((row) => (
                  <tr
                    key={`${row.company_id}-${row.period}`}
                    className="border-b last:border-0"
                  >
                    <td className="py-2 pr-4">{formatMonth(row.period)}</td>
                    <td className="py-2 pr-4">{row.company_id}</td>
                    <td className="py-2 pr-4 text-right">
                      {formatAmount(row.odoo_debit)}
                    </td>
                    <td className="py-2 pr-4 text-right">
                      {formatAmount(row.mart_debit)}
                    </td>
                    <td className="py-2 pr-4 text-right">
                      {formatAmount(row.odoo_credit)}
                    </td>
                    <td className="py-2 pr-4 text-right">
                      {formatAmount(row.mart_credit)}
                    </td>
                    <td className="py-2 text-right">
                      {formatInteger(row.accounts)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      )}
    </Card>
  );
}

function Models({ status }: { status: SyncStatus }) {
  const total = status.models.reduce((sum, model) => sum + model.rows, 0);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Datos copiados de Odoo</CardTitle>
        <CardDescription>
          {formatInteger(total)} filas en total.
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="tabular w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pr-4 font-medium">Datos</th>
              <th className="py-2 pr-4 text-right font-medium">Filas</th>
              <th className="py-2 pr-4 text-right font-medium">
                Última pasada
              </th>
              <th className="py-2 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody>
            {status.models.map((model) => {
              const state = MODEL_STATUS[model.status] ?? {
                label: model.status,
                tone: "muted",
              };
              return (
                <tr key={model.model} className="border-b last:border-0">
                  <td className="py-2 pr-4">
                    {model.label}
                    <span className="ml-2 hidden text-xs text-muted-foreground sm:inline">
                      {model.model}
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-right">
                    {formatInteger(model.rows)}
                  </td>
                  <td className="py-2 pr-4 text-right text-muted-foreground">
                    {model.rows_last_run || model.deleted_last_run
                      ? `${formatInteger(model.rows_last_run)} leídas` +
                        (model.deleted_last_run
                          ? ` · ${formatInteger(model.deleted_last_run)} borradas`
                          : "")
                      : "—"}
                  </td>
                  <td className="py-2">
                    <span className="inline-flex items-center gap-2">
                      <Dot tone={state.tone} />
                      {state.label}
                    </span>
                    {model.error ? (
                      <span className="block text-xs text-destructive">
                        {model.error}
                      </span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

function History({ runs }: { runs: SyncRun[] }) {
  if (runs.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Últimas sincronizaciones</CardTitle>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="tabular w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr className="border-b">
              <th className="py-2 pr-4 font-medium">Inicio</th>
              <th className="py-2 pr-4 font-medium">Origen</th>
              <th className="py-2 pr-4 text-right font-medium">Duración</th>
              <th className="py-2 pr-4 text-right font-medium">Filas leídas</th>
              <th className="py-2 font-medium">Resultado</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => {
              const state = RUN_STATUS[run.status];
              return (
                <tr key={run.id} className="border-b align-top last:border-0">
                  <td className="py-2 pr-4 whitespace-nowrap">
                    {formatDateTime(run.started_at)}
                  </td>
                  <td className="py-2 pr-4">
                    {run.trigger === "manual" ? "Manual" : "Programada"}
                  </td>
                  <td className="py-2 pr-4 text-right whitespace-nowrap">
                    {formatDuration(run.work_seconds)}
                  </td>
                  <td className="py-2 pr-4 text-right">
                    {formatInteger(run.rows_synced)}
                  </td>
                  <td className="py-2">
                    <span className="inline-flex items-center gap-2">
                      <Dot tone={state.tone} />
                      {state.label}
                    </span>
                    {[...(run.error ? [run.error] : []), ...run.warnings].map(
                      (message) => (
                        <span
                          key={message}
                          className="block text-xs text-muted-foreground"
                        >
                          {message}
                        </span>
                      ),
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

async function Content() {
  const user = await requireRole("cliente_admin");
  let status: SyncStatus;
  try {
    status = await getSyncStatus(user.tenantId);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return (
      <Alert variant="destructive" role="alert">
        <AlertTitle>{error.message}</AlertTitle>
        <AlertDescription>
          No se puede consultar el estado. Revisa la página Estado.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <>
      <Summary status={status} />
      <Reconciliation status={status} />
      <Models status={status} />
      <History runs={status.runs} />
      <Card>
        <CardHeader>
          <CardTitle>Empezar de cero</CardTitle>
          <CardDescription>
            Borra la copia de Odoo que guarda la app y lo calculado con ella (plan de cuentas asignado, previsiones e historial de
            sincronizaciones), para volver a copiar tu Odoo desde cero. Úsalo si las cifras no cuadran con Odoo o si antes estabas
            conectado a otro Odoo. Se conservan los usuarios, los informes y los ajustes. Hasta que termine la siguiente
            sincronización no habrá cifras. Las asignaciones del plan de cuentas hechas a mano se pierden y hay que repetirlas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ResetForm />
        </CardContent>
      </Card>
    </>
  );
}

export default function DataPage() {
  return (
    <div className="grid max-w-4xl gap-6 [&>*]:min-w-0">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Datos</h1>
        <p className="text-muted-foreground">
          La app trabaja sobre una copia de tu Odoo. Aquí ves qué se ha copiado,
          cuándo y si coincide con el original.
        </p>
      </div>
      <Suspense
        fallback={
          <div
            className="h-96 animate-pulse rounded-xl bg-muted"
            aria-busy="true"
            aria-label="Cargando"
          />
        }
      >
        <Content />
      </Suspense>
    </div>
  );
}
