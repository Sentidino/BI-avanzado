"use client";

import { useActionState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { submitConnection, type ConnectionFormState } from "./actions";
import { ConnectionSummary } from "./summary";

type Props = {
  initial: { url: string; database: string; login: string };
  /** Cuatro últimos caracteres de la clave guardada, si la hay. */
  savedKeyLast4: string | null;
};

export function ConnectionForm({ initial, savedKeyLast4 }: Props) {
  const initialState: ConnectionFormState = {
    status: "idle",
    values: initial,
    summary: null,
    error: null,
  };
  const [state, action, pending] = useActionState(submitConnection, initialState);

  return (
    <form action={action} className="grid gap-5">
      <div className="grid gap-2">
        <Label htmlFor="url">URL de Odoo</Label>
        <Input
          id="url"
          name="url"
          type="url"
          inputMode="url"
          placeholder="https://miempresa.odoo.com"
          autoComplete="off"
          required
          defaultValue={state.values.url}
        />
        <p className="text-sm text-muted-foreground">
          La dirección con la que entras a Odoo. Debe empezar por https://.
        </p>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="database">Base de datos</Label>
          <Input
            id="database"
            name="database"
            autoComplete="off"
            placeholder="miempresa"
            defaultValue={state.values.database}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="login">Usuario (email)</Label>
          <Input
            id="login"
            name="login"
            type="email"
            autoComplete="off"
            required
            defaultValue={state.values.login}
          />
        </div>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="apiKey">API key</Label>
        <Input
          id="apiKey"
          name="apiKey"
          type="password"
          autoComplete="off"
          required={!savedKeyLast4}
          placeholder={savedKeyLast4 ? `Guardada · termina en ${savedKeyLast4}` : undefined}
          aria-describedby="apiKey-help"
        />
        <p id="apiKey-help" className="text-sm text-muted-foreground">
          {savedKeyLast4
            ? "Déjala vacía para conservar la clave guardada, o escribe una nueva para sustituirla."
            : "Se genera en Odoo: Preferencias > Seguridad de la cuenta > Nueva clave API."}{" "}
          Se guarda cifrada y no se vuelve a mostrar.
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" name="intent" value="test" variant="outline" disabled={pending}>
          Probar conexión
        </Button>
        <Button type="submit" name="intent" value="save" disabled={pending}>
          Guardar
        </Button>
        {pending ? (
          <p role="status" className="self-center text-sm text-muted-foreground">
            Conectando con Odoo…
          </p>
        ) : null}
      </div>

      {state.error ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{state.error.message}</AlertTitle>
          {state.error.hint ? <AlertDescription>{state.error.hint}</AlertDescription> : null}
        </Alert>
      ) : null}

      {state.summary ? (
        <div className="grid gap-4 rounded-lg border bg-muted/30 p-4" role="status">
          <p className="font-medium text-success">
            {state.status === "saved"
              ? "Conexión guardada."
              : "La conexión funciona. Todavía no se ha guardado."}
          </p>
          {state.copyReset ? (
            <p className="text-sm">
              Es un Odoo distinto del anterior: se ha borrado la copia del anterior para no mezclar los datos. Ve a Ajustes &gt; Datos y lanza la sincronización para copiar este Odoo desde cero.
            </p>
          ) : null}
          <ConnectionSummary summary={state.summary} />
        </div>
      ) : null}
    </form>
  );
}
