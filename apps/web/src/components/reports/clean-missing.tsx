"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { cleanMissingPinsAction } from "./pin-actions";

/** Aviso de elementos fijados cuyo informe o elemento ya no existe, con el botón para quitarlos. */
export function CleanMissing({ count }: { count: number }) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <Alert>
      <AlertTitle>{count === 1 ? "Hay un elemento fijado que ya no existe" : `Hay ${count} elementos fijados que ya no existen`}</AlertTitle>
      <AlertDescription>
        <p>Su informe se ha cambiado o borrado. No se enseñan; puedes quitarlos de la lista.</p>
        <div className="mt-2 flex items-center gap-3">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const result = await cleanMissingPinsAction();
                setMessage(result.message);
                router.refresh();
              })
            }
          >
            Quitar los que ya no existen
          </Button>
          <span role="status" className="text-sm">
            {message}
          </span>
        </div>
      </AlertDescription>
    </Alert>
  );
}
