"use client";

import { ArrowDown, ArrowUp, Eye, EyeOff, LayoutGrid, RotateCcw, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { resetLayoutAction, saveLayoutAction } from "./layout-actions";

type Block = { id: string; label: string };

/**
 * Panel para que cada usuario ordene y oculte los bloques de una pantalla. Con botones, no con
 * arrastre: se usa igual con teclado, en móvil y con lector de pantalla.
 */
export function Personalize({
  slug,
  path,
  blocks,
  initialOrder,
  initialHidden,
  personalized,
}: {
  slug: string;
  path: string;
  blocks: Block[];
  initialOrder: string[];
  initialHidden: string[];
  personalized: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [order, setOrder] = useState(initialOrder);
  const [hidden, setHidden] = useState<string[]>(initialHidden);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const label = new Map(blocks.map((block) => [block.id, block.label]));

  function move(index: number, delta: number) {
    setOrder((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item!);
      return next;
    });
  }
  function reopen(value: boolean) {
    if (value) {
      setOrder(initialOrder);
      setHidden(initialHidden);
      setMessage(null);
    }
    setOpen(value);
  }

  return (
    <Dialog.Root open={open} onOpenChange={reopen}>
      <Dialog.Trigger asChild>
        <Button type="button" variant="outline" size="sm" className="h-9">
          <LayoutGrid aria-hidden />
          Personalizar
          {personalized ? <span className="ml-0.5 size-1.5 rounded-full bg-primary" aria-label="(con cambios)" /> : null}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)] grid max-h-[85dvh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 grid-cols-1 grid-rows-[auto_1fr_auto] [&>*]:min-w-0 rounded-xl border bg-popover text-popover-foreground shadow-xl outline-none">
          <div className="flex items-start justify-between gap-4 border-b p-5">
            <div>
              <Dialog.Title className="text-base font-semibold">Personalizar esta pantalla</Dialog.Title>
              <Dialog.Description className="mt-1 text-sm text-muted-foreground">
                Ordena y oculta los bloques. Solo cambia lo que ves tú; las cifras y los permisos son los mismos.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" aria-label="Cerrar" className="press grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
                <X aria-hidden className="size-4" />
              </button>
            </Dialog.Close>
          </div>
          <ol className="grid grid-cols-[minmax(0,1fr)] content-start gap-1 overflow-y-auto p-3" aria-label="Bloques, en el orden en que se ven">
            {order.map((id, index) => {
              const off = hidden.includes(id);
              const name = label.get(id) ?? id;
              return (
                <li key={id} className={cn("flex min-w-0 items-center gap-1 rounded-lg px-2 py-1.5", off ? "text-muted-foreground" : "bg-card")}>
                  <span className="tabular w-5 text-right text-xs text-muted-foreground">{index + 1}</span>
                  <span className={cn("min-w-0 flex-1 truncate text-sm", off && "line-through")}>{name}</span>
                  <button
                    type="button"
                    onClick={() => setHidden((current) => (off ? current.filter((h) => h !== id) : [...current, id]))}
                    aria-pressed={!off}
                    aria-label={`${off ? "Mostrar" : "Ocultar"} «${name}»`}
                    className="grid size-8 place-items-center rounded-md outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {off ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
                  </button>
                  <button type="button" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Subir «${name}»`} className="grid size-8 place-items-center rounded-md outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-30">
                    <ArrowUp aria-hidden className="size-4" />
                  </button>
                  <button type="button" onClick={() => move(index, 1)} disabled={index === order.length - 1} aria-label={`Bajar «${name}»`} className="grid size-8 place-items-center rounded-md outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-30">
                    <ArrowDown aria-hidden className="size-4" />
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t p-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending || !personalized}
              onClick={() =>
                start(async () => {
                  const result = await resetLayoutAction(slug, path);
                  setMessage(result.message);
                  if (result.ok) setOpen(false);
                })
              }
            >
              <RotateCcw aria-hidden />
              Restablecer
            </Button>
            <div className="flex items-center gap-2">
              {message ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {message}
                </p>
              ) : null}
              <Button
                type="button"
                size="sm"
                disabled={pending || hidden.length >= order.length}
                onClick={() =>
                  start(async () => {
                    const result = await saveLayoutAction(slug, path, order, hidden);
                    setMessage(result.message);
                    if (result.ok) setOpen(false);
                  })
                }
              >
                Guardar
              </Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
