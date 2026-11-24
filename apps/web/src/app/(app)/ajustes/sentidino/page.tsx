import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { formatDateTime, formatDuration, formatInteger } from "@/lib/format";
import { aiCost, dataVolume, recentErrors, recentSyncs, syncHealth } from "@/lib/operations";
import { databaseRegion, functionRegion } from "@/lib/privacy";
import { requireRole } from "@/lib/session";

export const metadata: Metadata = { title: "Panel de Sentidiño" };

const usd = (value: number, digits = 2) => `${value.toFixed(digits).replace(".", ",")} $`;

const STATUS_LABELS: Record<string, string> = {
  correcta: "Correcta",
  con_avisos: "Con avisos",
  error: "Error",
  en_curso: "En curso",
};

const OUTCOME_LABELS: Record<string, string> = {
  ok: "Respondidas",
  sin_verificar: "Con cifras sin verificar",
  rechazada: "Rechazadas",
  error: "Con error",
  limite: "Cortadas por límite",
};

function Tile({ label, value, note, warn = false }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`mt-1 text-xl font-semibold tracking-tight tabular ${warn ? "text-destructive" : ""}`}>{value}</dd>
      {note ? <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd> : null}
    </div>
  );
}

function Heading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="text-xl font-semibold tracking-tight">
      {children}
    </h2>
  );
}

async function Panel() {
  const user = await requireRole("sentidino_admin");
  const [health, syncs, errors, cost, volume] = await Promise.all([
    syncHealth(user.tenantId),
    recentSyncs(user.tenantId),
    recentErrors(user.tenantId),
    aiCost(user.tenantId),
    dataVolume(user.tenantId),
  ]);
  const db = databaseRegion(process.env.DATABASE_URL);
  const fn = functionRegion(process.env.VERCEL_REGION);
  const errorCount = errors.reduce((sum, item) => sum + item.veces, 0);
  const regionNote = (eu: boolean | null) => (eu === true ? "Dentro de la UE" : eu === false ? "Fuera de la UE" : "Sin comprobar");

  return (
    <div className="grid gap-10">
      <section aria-labelledby="estado" className="grid gap-3">
        <Heading id="estado">Estado</Heading>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile
            label="Sincronizaciones correctas (30 días)"
            value={`${formatInteger(health.correctas)} de ${formatInteger(health.ejecuciones)}`}
            warn={health.ejecuciones > 0 && health.correctas < health.ejecuciones}
          />
          <Tile
            label="Duración media de una sincronización"
            value={health.mediaSegundos === null ? "—" : formatDuration(health.mediaSegundos)}
            note={health.maxSegundos === null ? undefined : `La más larga: ${formatDuration(health.maxSegundos)}`}
          />
          <Tile label="Meses que no cuadran con Odoo" value={formatInteger(health.descuadres)} warn={health.descuadres > 0} />
          <Tile label="Errores del servidor (7 días)" value={formatInteger(errorCount)} warn={errorCount > 0} />
          <Tile label="Base de datos" value={db.label} note={regionNote(db.eu)} warn={db.eu === false} />
          <Tile label="Servidor de la aplicación" value={fn.label} note={regionNote(fn.eu)} warn={fn.eu === false} />
          <Tile label="Apuntes copiados de Odoo" value={formatInteger(volume.apuntes)} note={`Base de datos: ${volume.tamano}`} />
          <Tile label="Usuarios activos" value={formatInteger(volume.usuarios)} />
        </dl>
      </section>

      <section aria-labelledby="coste" className="grid gap-3">
        <Heading id="coste">Coste de IA</Heading>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Este mes" value={usd(cost.mes.coste)} note={`${formatInteger(cost.mes.preguntas)} peticiones`} />
          <Tile
            label="Coste medio por petición"
            value={cost.mes.preguntas ? usd(cost.mes.coste / cost.mes.preguntas, 4) : "—"}
          />
          <Tile label="Mes anterior" value={usd(cost.mesAnterior.coste)} note={`${formatInteger(cost.mesAnterior.preguntas)} peticiones`} />
          <Tile
            label="Resultado de las respuestas"
            value={cost.porResultado.length ? `${formatInteger(cost.porResultado.find((r) => r.resultado === "ok")?.preguntas ?? 0)} correctas` : "—"}
            note={cost.porResultado.filter((r) => r.resultado !== "ok").map((r) => `${OUTCOME_LABELS[r.resultado] ?? r.resultado}: ${r.preguntas}`).join(" · ") || undefined}
          />
        </dl>
        {cost.porUsuario.length ? (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">Coste de IA por usuario este mes</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">Usuario</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Peticiones</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Coste</th>
                </tr>
              </thead>
              <tbody>
                {cost.porUsuario.map((row) => (
                  <tr key={row.nombre} className="border-b last:border-0">
                    <td className="px-4 py-2">{row.nombre}</td>
                    <td className="tabular px-4 py-2 text-right">{formatInteger(row.preguntas)}</td>
                    <td className="tabular px-4 py-2 text-right">{usd(row.coste)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <p className="text-sm text-muted-foreground">
          Calculado con las tarifas públicas de Anthropic; la factura real es la de la cuenta de Sentidiño. Incluye las preguntas
          al asistente y los informes creados con IA.
        </p>
      </section>

      <section aria-labelledby="sincronizaciones" className="grid gap-3">
        <Heading id="sincronizaciones">Últimas sincronizaciones</Heading>
        {syncs.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Todavía no hay ninguna.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Últimas sincronizaciones</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">Inicio</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Tipo</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Estado</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Trabajo</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Filas</th>
                </tr>
              </thead>
              <tbody>
                {syncs.map((run) => (
                  <tr key={run.id} className="border-b align-top last:border-0">
                    <td className="tabular whitespace-nowrap px-4 py-2 text-muted-foreground">{formatDateTime(run.inicio)}</td>
                    <td className="px-4 py-2">{run.disparo === "manual" ? "Manual" : "Programada"}</td>
                    <td className={`px-4 py-2 ${run.estado === "error" ? "text-destructive" : ""}`}>
                      {STATUS_LABELS[run.estado] ?? run.estado}
                      {run.error ? <span className="block text-xs text-muted-foreground">{run.error}</span> : null}
                    </td>
                    <td className="tabular px-4 py-2 text-right">{formatDuration(run.segundos)}</td>
                    <td className="tabular px-4 py-2 text-right">{formatInteger(run.filas)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="errores" className="grid gap-3">
        <Heading id="errores">Errores de los últimos 7 días</Heading>
        {errors.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Ninguno.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Errores agrupados por tipo y lugar</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">Dónde</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Tipo</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">Veces</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Último</th>
                </tr>
              </thead>
              <tbody>
                {errors.map((row) => (
                  <tr key={`${row.origen}-${row.tipo}-${row.lugar}`} className="border-b last:border-0">
                    <td className="px-4 py-2">
                      <span className="text-xs text-muted-foreground">{row.origen === "web" ? "Interfaz" : "Motor"} · </span>
                      <code className="text-xs">{row.lugar}</code>
                    </td>
                    <td className="px-4 py-2">{row.tipo}</td>
                    <td className="tabular px-4 py-2 text-right">{formatInteger(row.veces)}</td>
                    <td className="tabular whitespace-nowrap px-4 py-2 text-muted-foreground">{formatDateTime(row.ultima)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-sm text-muted-foreground">
          Solo se guarda el tipo de error y la ruta, nunca el mensaje, que podría llevar datos del cliente. El detalle completo
          está en los registros de Vercel. <Link href="/estado" className="underline underline-offset-4">Estado del servicio</Link>
        </p>
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Panel de Sentidiño</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Salud de este despliegue: sincronizaciones, cuadre, errores, región de los datos y coste de IA. Solo lo ven los
          administradores de Sentidiño.
        </p>
      </header>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Panel />
      </Suspense>
    </div>
  );
}
