"use client";

import { Printer } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DRAW_ALL_EVENT } from "@/components/charts/echart";
import { isTheme, THEME_EVENT } from "@/lib/theme";

/**
 * Exporta la página a PDF con el diálogo de impresión del navegador. Mientras se imprime se usa el
 * fondo claro, para que las gráficas salgan con tinta oscura sobre papel blanco.
 */
export function PrintButton({ disabled = false }: { disabled?: boolean }) {
  const print = () => {
    const root = document.documentElement;
    const previous = root.dataset.theme;
    const setTheme = (theme: string | undefined) => {
      if (theme) root.dataset.theme = theme;
      window.dispatchEvent(new Event(THEME_EVENT));
    };
    const restore = () => {
      window.removeEventListener("afterprint", restore);
      if (isTheme(previous) && previous !== "claro") setTheme(previous);
    };
    window.addEventListener("afterprint", restore);
    if (previous !== "claro") setTheme("claro");
    // Se dibujan todas las gráficas, también las que aún no se han visto, y se les da un momento.
    window.dispatchEvent(new Event(DRAW_ALL_EVENT));
    window.setTimeout(() => window.print(), 600);
  };
  return (
    <Button type="button" variant="outline" size="sm" className="h-9" onClick={print} disabled={disabled} title="Guardar la página como PDF">
      <Printer aria-hidden />
      PDF
    </Button>
  );
}
