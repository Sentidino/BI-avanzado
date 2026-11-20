import type { Metadata } from "next";
import { Suspense } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EngineError } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { getOdooConnection, type OdooConnection } from "@/lib/odoo";
import { requireRole } from "@/lib/session";

import { removeApiKey } from "./actions";
import { ConnectionForm } from "./connection-form";
import { ConnectionSummary } from "./summary";

export const metadata: Metadata = { title: "Conexión a Odoo" };

/** La prueba de conexión encadena una veintena de llamadas a Odoo. */
export const maxDuration = 60;

function CurrentState({ connection }: { connection: OdooConnection }) {
  if (!connection.configured) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-3">
          Conexión guardada
          {connection.has_api_key ? (
            connection.last_test_ok === false ? (
              <Badge variant="destructive">La última prueba falló</Badge>
            ) : (
              <Badge variant="secondary">
                <span aria-hidden className="size-2 rounded-full bg-success" />
                Activa
              </Badge>
            )
          ) : (
            <Badge variant="outline">Sin API key</Badge>
          )}
        </CardTitle>
        <CardDescription>
          {connection.url}
          {connection.last_test_at
            ? ` · última comprobación: ${formatDateTime(connection.last_test_at)}`
            : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {connection.error ? (
          <Alert variant="destructive">
            <AlertTitle>{connection.error.message}</AlertTitle>
            {connection.error.hint ? (
              <AlertDescription>{connection.error.hint}</AlertDescription>
            ) : null}
          </Alert>
        ) : null}
        {connection.summary ? <ConnectionSummary summary={connection.summary} /> : null}
        {connection.has_api_key ? (
          <form action={removeApiKey} className="border-t pt-4">
            <Button type="submit" variant="outline" size="sm">
              Borrar la API key guardada
            </Button>
            <p className="mt-2 text-sm text-muted-foreground">
              La clave termina en <code>{connection.api_key_last4}</code>. Al borrarla, la app deja
              de poder leer de Odoo hasta que guardes una nueva.
            </p>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

async function Content() {
  const user = await requireRole("cliente_admin");
  let connection: OdooConnection;
  try {
    connection = await getOdooConnection(user.tenantId);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return (
      <Alert variant="destructive" role="alert">
        <AlertTitle>{error.message}</AlertTitle>
        <AlertDescription>
          No se puede consultar la conexión. Revisa la página Estado.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <>
      <CurrentState connection={connection} />
      <Card>
        <CardHeader>
          <CardTitle>{connection.configured ? "Cambiar la conexión" : "Conectar tu Odoo"}</CardTitle>
          <CardDescription>
            La app solo lee de Odoo: nunca crea, modifica ni borra nada en tu ERP. Usa un usuario
            con permisos de lectura.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ConnectionForm
            // Tras guardar o borrar la clave, el formulario parte de los datos nuevos.
            key={`${connection.url}|${connection.api_key_last4}`}
            initial={{
              url: connection.url ?? "",
              database: connection.database ?? "",
              login: connection.login ?? "",
            }}
            savedKeyLast4={connection.has_api_key ? connection.api_key_last4 : null}
          />
        </CardContent>
      </Card>
    </>
  );
}

export default function ConnectionPage() {
  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Conexión a Odoo</h1>
        <p className="text-muted-foreground">
          Conecta el Odoo de tu empresa con su dirección y una API key.
        </p>
      </div>
      <Suspense
        fallback={
          <div className="h-80 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Cargando" />
        }
      >
        <Content />
      </Suspense>
    </div>
  );
}
