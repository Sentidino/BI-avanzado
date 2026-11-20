"use client";

import { useActionState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MIN_PASSWORD_LENGTH } from "@/lib/password";

import { setup, type SetupState } from "./actions";

const initialState: SetupState = {
  error: null,
  values: { tenantName: "", name: "", email: "" },
};

export function SetupForm() {
  const [state, action, pending] = useActionState(setup, initialState);

  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-2">
        <Label htmlFor="token">Código de instalación</Label>
        <Input id="token" name="token" type="password" autoComplete="off" required />
        <p className="text-sm text-muted-foreground">
          Es el valor de la variable SETUP_TOKEN del proyecto en Vercel.
        </p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="tenantName">Nombre de la empresa cliente</Label>
        <Input
          id="tenantName"
          name="tenantName"
          required
          maxLength={200}
          defaultValue={state.values.tenantName}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="name">Tu nombre</Label>
        <Input
          id="name"
          name="name"
          autoComplete="name"
          required
          maxLength={200}
          defaultValue={state.values.name}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          defaultValue={state.values.email}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">Contraseña</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={MIN_PASSWORD_LENGTH}
        />
        <p className="text-sm text-muted-foreground">Mínimo {MIN_PASSWORD_LENGTH} caracteres.</p>
      </div>
      {state.error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Creando…" : "Crear administrador"}
      </Button>
    </form>
  );
}
