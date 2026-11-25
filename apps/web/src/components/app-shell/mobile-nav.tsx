"use client";

import { Menu, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useState } from "react";

import type { NavGroup } from "@/lib/nav";

import { SidebarNav } from "./sidebar-nav";

/** Menú en móvil y tableta: un cajón lateral que se cierra al elegir una página. */
export function MobileNav({ groups, brand }: { groups: NavGroup[]; brand: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label="Abrir el menú"
          className="press grid size-9 place-items-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 lg:hidden"
        >
          <Menu aria-hidden className="size-5" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)] lg:hidden" />
        <Dialog.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r bg-sidebar text-sidebar-foreground shadow-xl outline-none data-[state=open]:animate-[drawer-in_200ms_var(--ease-out)] lg:hidden">
          <div className="flex h-14 items-center justify-between border-b px-4">
            <Dialog.Title asChild>
              <div>{brand}</div>
            </Dialog.Title>
            <Dialog.Description className="sr-only">Páginas de la aplicación</Dialog.Description>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Cerrar el menú"
                className="press grid size-9 place-items-center rounded-md text-sidebar-muted outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <X aria-hidden className="size-5" />
              </button>
            </Dialog.Close>
          </div>
          <div className="flex-1 overflow-y-auto px-3 py-4">
            <SidebarNav groups={groups} label="Principal (móvil)" onNavigate={() => setOpen(false)} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
