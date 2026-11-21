"use client";

import { Sparkles, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { Chat } from "@/components/assistant/chat";
import { useAssistant } from "@/components/assistant/provider";
import { cn } from "@/lib/utils";

/** Botón flotante y panel lateral del asistente, disponibles en toda la app. */
export function AssistantPanel() {
  const assistant = useAssistant();
  const pathname = usePathname();
  const open = assistant?.open ?? false;
  const close = assistant?.close;

  useEffect(() => {
    if (!open || !close) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  // En la página Preguntar la conversación ya ocupa la pantalla.
  if (!assistant || pathname === "/preguntar") return null;

  return (
    <>
      {!open ? (
        <button
          type="button"
          onClick={() => assistant.ask()}
          className="press fixed right-4 bottom-4 z-40 inline-flex h-11 items-center gap-2 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground shadow-lg outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 print:hidden"
        >
          <Sparkles aria-hidden className="size-4" />
          Preguntar
        </button>
      ) : null}
      <aside
        role="dialog"
        aria-label="Asistente"
        aria-hidden={!open}
        inert={!open}
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex w-full max-w-[440px] flex-col border-l bg-background shadow-2xl transition-transform duration-200 print:hidden",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <header className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Sparkles aria-hidden className="size-4 text-primary" />
            Pregunta al asistente
          </h2>
          <button
            type="button"
            onClick={assistant.close}
            aria-label="Cerrar el asistente"
            className="grid size-8 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X aria-hidden className="size-4" />
          </button>
        </header>
        <Chat pending={assistant.pending} onConsumed={assistant.consume} className="min-h-0 flex-1" />
      </aside>
    </>
  );
}
