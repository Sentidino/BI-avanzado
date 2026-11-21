"use client";

import { CloudSun, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

import { isTheme, THEME_EVENT, THEME_STORAGE_KEY, type Theme } from "@/lib/theme";
import { cn } from "@/lib/utils";

function subscribe(callback: () => void) {
  window.addEventListener(THEME_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(THEME_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function current(): Theme {
  const value = document.documentElement.dataset.theme;
  return isTheme(value) ? value : "claro";
}

/** Tema activo. En el servidor se asume el claro; el script de <head> ya ha puesto el real. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current, () => "claro");
}

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Sin almacenamiento (modo privado estricto) el tema vale solo para esta visita.
  }
  window.dispatchEvent(new Event(THEME_EVENT));
}

const OPTIONS = [
  { id: "claro", label: "Claro", Icon: Sun },
  { id: "cielo", label: "Cielo", Icon: CloudSun },
  { id: "oscuro", label: "Oscuro", Icon: Moon },
] as const;

export function ThemeSwitcher({ className }: { className?: string }) {
  const theme = useTheme();
  return (
    <div role="group" aria-label="Fondo de la aplicación" className={cn("flex rounded-lg border p-0.5", className)}>
      {OPTIONS.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          title={`Fondo ${label.toLowerCase()}`}
          aria-label={`Fondo ${label.toLowerCase()}`}
          aria-pressed={theme === id}
          onClick={() => setTheme(id)}
          className={cn(
            "grid size-8 place-items-center rounded-md text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
            theme === id && "bg-secondary text-foreground",
          )}
        >
          <Icon aria-hidden className="size-4" />
        </button>
      ))}
    </div>
  );
}
