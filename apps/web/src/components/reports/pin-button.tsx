"use client";

import { Pin, PinOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { cn } from "@/lib/utils";

import { togglePinAction } from "./pin-actions";

/**
 * «Añadir a mi dashboard» / «Quitar de mi dashboard» en un elemento de un informe. Va sobre el borde
 * superior de la tarjeta para no pisar sus controles, y no se imprime.
 */
export function PinButton({ pinKey, path, title, pinned }: { pinKey: string; path: string; title: string; pinned: boolean }) {
  const router = useRouter();
  const [state, setState] = useState(pinned);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const action = state ? "Quitar de mi dashboard" : "Añadir a mi dashboard";
  const click = () =>
    start(async () => {
      const result = await togglePinAction(pinKey, path);
      setMessage(result.message);
      if (result.ok && result.pinned !== undefined) {
        setState(result.pinned);
        router.refresh();
      }
    });
  return (
    <div className="absolute -top-3.5 right-3 z-10 flex items-center gap-2 print:hidden">
      <p role="status" aria-live="polite" className={cn("rounded-md border bg-popover px-2 py-0.5 text-xs text-muted-foreground shadow-xs", !message && "sr-only")}>
        {message}
      </p>
      <button
        type="button"
        onClick={click}
        disabled={pending}
        aria-pressed={state}
        title={action}
        className={cn(
          "press inline-flex h-7 items-center gap-1 rounded-full border bg-card px-2.5 text-xs font-medium outline-none transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60",
          state ? "text-primary" : "text-muted-foreground hover:text-foreground",
        )}
      >
        {state ? <PinOff aria-hidden className="size-3.5" /> : <Pin aria-hidden className="size-3.5" />}
        <span className="sr-only sm:not-sr-only">{state ? "Quitar" : "Fijar"}</span>
        <span className="sr-only">
          {" "}
          «{title}» {state ? "de" : "a"} mi dashboard
        </span>
      </button>
    </div>
  );
}
