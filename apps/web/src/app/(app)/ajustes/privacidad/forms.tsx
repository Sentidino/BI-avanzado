"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { deleteEverything, saveContacts, type PrivacyState } from "./actions";

const INITIAL: PrivacyState = { ok: false, message: null };

function Result({ state }: { state: PrivacyState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={state.ok ? "text-sm text-success" : "text-sm text-destructive"}>
      {state.message}
    </p>
  );
}

export function ContactsForm({ client, processor, canEditProcessor }: { client: string; processor: string; canEditProcessor: boolean }) {
  const [state, action, pending] = useActionState(saveContacts, INITIAL);
  // Campos controlados: si la acción rechaza algo, lo escrito no se pierde.
  const [clientEmail, setClientEmail] = useState(client);
  const [processorEmail, setProcessorEmail] = useState(processor);
  return (
    <form action={action} className="grid max-w-xl gap-5">
      <div className="grid gap-2">
        <Label htmlFor="privacidad-cliente">Correo de privacidad de la empresa</Label>
        <Input id="privacidad-cliente" name="cliente" type="email" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)} placeholder="privacidad@tuempresa.es" />
        <p className="text-xs text-muted-foreground">A él se dirigen las solicitudes de acceso, rectificación o borrado. La empresa es la responsable de sus datos.</p>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="privacidad-sentidino">Correo de Sentidiño, encargado del tratamiento</Label>
        <Input
          id="privacidad-sentidino"
          name={canEditProcessor ? "sentidino" : undefined}
          type="email"
          value={processorEmail}
          onChange={(e) => setProcessorEmail(e.target.value)}
          disabled={!canEditProcessor}
          placeholder="privacidad@sentidino.es"
        />
        <p className="text-xs text-muted-foreground">Recibe copia de cada solicitud. {canEditProcessor ? "" : "Lo configura Sentidiño."}</p>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}

export function DeleteForm({ name }: { name: string }) {
  const [state, action, pending] = useActionState(deleteEverything, INITIAL);
  const [typed, setTyped] = useState("");
  return (
    <form action={action} className="grid max-w-xl gap-3">
      <Label htmlFor="borrar-confirmacion">
        Para confirmar, escribe <strong className="font-semibold">{name}</strong>
      </Label>
      <Input id="borrar-confirmacion" name="confirmacion" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="destructive" disabled={pending || typed.trim() !== name}>
          {pending ? "Borrando…" : "Borrar todos los datos"}
        </Button>
        <Result state={state} />
      </div>
    </form>
  );
}
