"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { syncStep } from "./actions";

type Progress = { stage: string; detail: string | null };

type Props = {
  canSync: boolean;
  /** Hay una sincronización empezada que no ha terminado. */
  pending: boolean;
  initialProgress: Progress | null;
};

const WAIT_WHEN_BUSY_MS = 4000;
const MAX_STEPS = 600;

export function SyncPanel({ canSync, pending, initialProgress }: Props) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(initialProgress);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const cancelled = useRef(false);

  async function start() {
    cancelled.current = false;
    setRunning(true);
    setError(null);
    setFinished(false);
    try {
      // Cada llamada es un tramo corto; se repite hasta que el motor dice que ha terminado.
      for (let step = 0; step < MAX_STEPS && !cancelled.current; step += 1) {
        const state = await syncStep(step === 0);
        const current = state.status?.current;
        if (current)
          setProgress({ stage: current.stage_label, detail: current.progress });
        if (state.error) setError(state.error);
        if (state.done) {
          setFinished(!state.error);
          break;
        }
        if (state.busy)
          await new Promise((resolve) =>
            setTimeout(resolve, WAIT_WHEN_BUSY_MS),
          );
      }
    } catch {
      setError(
        "Se ha perdido la conexión. El trabajo hecho está guardado: pulsa de nuevo para continuar.",
      );
    } finally {
      setRunning(false);
      router.refresh();
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={start} disabled={running || !canSync}>
          {running
            ? "Sincronizando…"
            : pending
              ? "Continuar sincronización"
              : "Sincronizar ahora"}
        </Button>
        {running ? (
          <Button variant="outline" onClick={() => (cancelled.current = true)}>
            Pausar
          </Button>
        ) : null}
      </div>

      {running || (pending && progress) ? (
        <p
          role="status"
          aria-live="polite"
          className="text-sm text-muted-foreground"
        >
          <span className="font-medium text-foreground">
            {progress?.stage ?? "Empezando"}
          </span>
          {progress?.detail ? ` · ${progress.detail}` : null}
          {running
            ? ". Puedes dejar esta pestaña abierta; si la cierras, se continúa donde se quedó."
            : ". Está a medias."}
        </p>
      ) : null}

      {finished ? (
        <p role="status" className="text-sm font-medium text-success">
          Sincronización terminada.
        </p>
      ) : null}

      {error ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>{error}</AlertTitle>
          <AlertDescription>
            Lo ya copiado no se pierde. Si el problema es de la conexión,
            revísala en Conexión.
          </AlertDescription>
        </Alert>
      ) : null}

      {!canSync ? (
        <p className="text-sm text-muted-foreground">
          Antes hay que guardar la conexión a Odoo en la pantalla Conexión.
        </p>
      ) : null}
    </div>
  );
}
