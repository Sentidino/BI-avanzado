import type { Metadata } from "next";
import { Suspense } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EngineError, getEngineStatus, type EngineStatus } from "@/lib/engine";
import { formatDateTime, formatInteger } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Estado" };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular text-right font-medium">{children}</dd>
    </div>
  );
}

function Ok({ ok, yes, no }: { ok: boolean; yes: string; no: string }) {
  return (
    <Badge variant={ok ? "secondary" : "destructive"}>
      <span
        aria-hidden
        className={`size-2 rounded-full ${ok ? "bg-success" : "bg-current"}`}
      />
      {ok ? yes : no}
    </Badge>
  );
}

function StatusCards({ status }: { status: EngineStatus }) {
  const { database } = status;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Motor</CardTitle>
          <CardDescription>Servicio de cálculo en Python.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            <Row label="Conexión">
              <Ok ok yes="Responde" no="No responde" />
            </Row>
            <Row label="Versión">{status.version}</Row>
            <Row label="Métricas en el catálogo">
              {status.catalog_metrics ?? "No disponible"}
            </Row>
            <Row label="Hora de la respuesta">{formatDateTime(status.time)}</Row>
          </dl>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Base de datos</CardTitle>
          <CardDescription>PostgreSQL, vista desde el motor.</CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="divide-y">
            <Row label="Conexión">
              <Ok ok={database.connected} yes="Conectada" no="Sin conexión" />
            </Row>
            <Row label="Versión de PostgreSQL">{database.server_version ?? "—"}</Row>
            <Row label="Latencia">
              {database.latency_ms === null ? "—" : `${formatInteger(database.latency_ms)} ms`}
            </Row>
            <Row label="Migración aplicada">{database.migration ?? "Ninguna"}</Row>
          </dl>
          {database.error ? (
            <p className="mt-3 text-sm text-destructive">{database.error}</p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

const ERROR_HELP: Record<EngineError["kind"], string> = {
  config: "Revisa las variables de entorno ENGINE_URL y ENGINE_SHARED_SECRET del proyecto web.",
  unreachable: "Comprueba que el proyecto del motor está desplegado y que ENGINE_URL apunta a él.",
  unauthorized: "ENGINE_SHARED_SECRET debe tener el mismo valor en la interfaz y en el motor.",
  invalid: "La interfaz y el motor pueden estar en versiones distintas. Vuelve a desplegar ambos.",
  rejected: "La interfaz y el motor pueden estar en versiones distintas. Vuelve a desplegar ambos.",
  restricted: "Tu usuario no tiene acceso a esta información.",
};

async function EngineStatusPanel() {
  await getCurrentUser();
  let status: EngineStatus;
  try {
    status = await getEngineStatus();
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return (
      <Alert variant="destructive" role="alert">
        <AlertTitle>{error.message}</AlertTitle>
        <AlertDescription>{ERROR_HELP[error.kind]}</AlertDescription>
      </Alert>
    );
  }
  return <StatusCards status={status} />;
}

function Skeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Cargando estado">
      <div className="h-56 animate-pulse rounded-xl bg-muted" />
      <div className="h-56 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

export default function StatusPage() {
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Estado</h1>
        <p className="text-muted-foreground">
          Comprobación en directo de la conexión entre la interfaz, el motor y la base de datos.
        </p>
      </div>
      <Suspense fallback={<Skeleton />}>
        <EngineStatusPanel />
      </Suspense>
    </div>
  );
}
