import type { Metadata } from "next";
import { Suspense } from "react";

import { formatDate } from "@/lib/format";
import { getProjectSettings } from "@/lib/projects";
import { requireRole } from "@/lib/session";

import { SettingsForm } from "./form";

export const metadata: Metadata = { title: "Proyectos" };

async function Settings() {
  const user = await requireRole("cliente_admin");
  const settings = await getProjectSettings(user.tenantId);
  return (
    <section aria-labelledby="umbrales" className="rounded-xl border bg-card p-5 sm:p-6">
      <h2 id="umbrales" className="text-base font-semibold tracking-tight">
        Umbrales de alerta
      </h2>
      <p className="mt-1 mb-4 max-w-[72ch] text-sm text-muted-foreground">
        Son los mismos para todos los proyectos. Las alertas aparecen en la cartera, en la ficha de cada proyecto y en «Alertas de proyectos», para la gerencia y para cada responsable en sus proyectos.{" "}
        {settings.personalizados && settings.actualizado ? `Último cambio: ${formatDate(settings.actualizado.slice(0, 10))}.` : "Ahora mismo son los valores iniciales: nadie los ha fijado todavía."}
      </p>
      <SettingsForm initial={settings} />
    </section>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Proyectos</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">Cuándo debe saltar una alerta de margen, plazo o coste. Solo la administración los cambia; el presupuesto de cada proyecto se edita en su ficha.</p>
      </header>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <Settings />
      </Suspense>
    </div>
  );
}
