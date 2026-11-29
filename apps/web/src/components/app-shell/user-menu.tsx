"use client";

import { Check, ChevronDown, CloudSun, LogOut, Moon, Sun } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useRef } from "react";

import { setTheme, useTheme } from "@/components/theme-switcher";
import { cn } from "@/lib/utils";

const THEMES = [
  { id: "claro", label: "Claro", Icon: Sun },
  { id: "cielo", label: "Cielo", Icon: CloudSun },
  { id: "oscuro", label: "Oscuro", Icon: Moon },
] as const;

const item =
  "flex h-9 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none select-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase() || "?";
}

/** Quién ha entrado, el fondo de la aplicación y la salida, en un solo menú. */
export function UserMenu({ name, email, role, logout }: { name: string; email: string; role: string; logout: () => Promise<void> }) {
  const theme = useTheme();
  // El formulario vive fuera del menú: al elegir «Salir» el menú se cierra y se desmonta.
  const form = useRef<HTMLFormElement>(null);
  return (
    <>
    <form ref={form} action={logout} hidden />
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`Menú de ${name}`}
          className="press flex h-9 items-center gap-2 rounded-md pr-1.5 pl-1 text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {/* Las iniciales se pintan con CSS: no son texto, así que el nombre accesible del botón («Menú de …»)
              contiene todo el texto visible (la regla de «etiqueta en el nombre», WCAG 2.5.3). */}
          <span aria-hidden data-initials={initials(name)} className="grid size-7 place-items-center rounded-full bg-primary/12 text-xs font-semibold text-primary before:content-[attr(data-initials)]" />
          <span className="hidden max-w-36 truncate font-medium sm:inline">{name}</span>
          <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="pop z-50 w-64 rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg">
          <div className="px-2 py-2">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="truncate text-xs text-muted-foreground">{email}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{role}</p>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Label className="px-2 pt-1 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">Fondo</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={theme} onValueChange={(value) => setTheme(value as (typeof THEMES)[number]["id"])}>
            {THEMES.map(({ id, label, Icon }) => (
              <DropdownMenu.RadioItem key={id} value={id} className={item} onSelect={(event) => event.preventDefault()}>
                <Icon aria-hidden className="size-4 text-muted-foreground" />
                <span className="flex-1">{label}</span>
                <DropdownMenu.ItemIndicator>
                  <Check aria-hidden className="size-4 text-primary" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={cn(item, "text-destructive data-[highlighted]:text-destructive")} onSelect={() => form.current?.requestSubmit()}>
            <LogOut aria-hidden className="size-4" />
            Salir
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    </>
  );
}
