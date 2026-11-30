"use client";

import { useActionState, useState } from "react";

import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { updateBrand, type BrandState } from "./actions";

const INITIAL: BrandState = { ok: false, message: null };

export function BrandForm({ name, color, logo }: { name: string; color: string | null; logo: string | null }) {
  const [state, action, pending] = useActionState(updateBrand, INITIAL);
  const [draftName, setDraftName] = useState(name);
  const [useColor, setUseColor] = useState(color !== null);
  const [draftColor, setDraftColor] = useState(color ?? "#1d4ed8");

  return (
    <form action={action} className="grid max-w-xl gap-6">
      <div className="grid gap-2">
        <Label htmlFor="nombre">Nombre que se muestra</Label>
        <Input
          id="nombre"
          name="nombre"
          maxLength={60}
          value={draftName}
          onChange={(event) => setDraftName(event.target.value)}
          placeholder="Sentidiño BI+"
        />
        <p className="text-xs text-muted-foreground">Aparece en la cabecera. Vacío, se usa «Sentidiño BI+».</p>
      </div>

      <div className="grid gap-2">
        <span className="text-sm leading-none font-medium">Color de acento</span>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="usar_color"
            checked={useColor}
            onChange={(event) => setUseColor(event.target.checked)}
            className="size-4 accent-[var(--primary)]"
          />
          Usar un color propio
        </label>
        <div className="flex items-center gap-3">
          <input
            type="color"
            name="color"
            aria-label="Color de acento"
            value={draftColor}
            disabled={!useColor}
            onChange={(event) => setDraftColor(event.target.value)}
            className="h-10 w-16 cursor-pointer rounded-md border border-input bg-transparent p-1 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <span className="tabular text-sm text-muted-foreground">{useColor ? draftColor : "Azul de Sentidiño"}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Se usa en botones, enlaces y foco. Si es demasiado claro u oscuro para leerse, se ajusta solo. Las
          gráficas conservan sus colores.
        </p>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="logo">Logotipo</Label>
        <div className="flex items-center gap-4 rounded-lg border bg-card px-4 py-3">
          <Brand name={draftName || "Sentidiño BI+"} logo={logo} />
          <span className="text-xs text-muted-foreground">Así se ve ahora</span>
        </div>
        <Input id="logo" name="logo" type="file" accept="image/png,image/jpeg,image/webp" />
        <p className="text-xs text-muted-foreground">PNG, JPEG o WebP de hasta 100 KB. Mejor apaisado y con fondo transparente.</p>
        {logo ? (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="quitar_logo" className="size-4 accent-[var(--primary)]" />
            Quitar el logotipo actual
          </label>
        ) : null}
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar marca"}
        </Button>
        {state.message ? (
          <p role="status" className={state.ok ? "text-sm text-success" : "text-sm text-destructive"}>
            {state.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
