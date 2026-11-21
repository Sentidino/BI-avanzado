import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ReportEditor } from "@/components/reports/editor";
import { getCatalog } from "@/lib/reports/catalog";
import { reportSchema } from "@/lib/reports/schema";
import { requireRole } from "@/lib/session";

export const metadata: Metadata = { title: "Nuevo informe" };
// La propuesta con IA puede tardar: una o varias llamadas a Claude con validación entre medias.
export const maxDuration = 120;

/** Punto de partida de un informe en blanco: unas tarjetas y una evolución. */
const BLANK = reportSchema.parse({
  esquema: 1,
  slug: "nuevo-informe",
  titulo: "Nuevo informe",
  descripcion: "",
  elementos: [
    { id: "indicadores", tipo: "kpi", pos: { x: 0, y: 0, w: 12, h: 2 }, grupos: [{ metricas: ["ingresos", "ebitda", "resultado_neto"] }] },
    { id: "evolucion", tipo: "grafica", forma: "evolucion", pos: { x: 0, y: 2, w: 12, h: 3 }, titulo: "Evolución de los ingresos", metricas: ["ingresos"] },
  ],
});

async function Editor() {
  const user = await requireRole("cliente_admin");
  const catalog = await getCatalog(user.tenantId);
  return <ReportEditor initial={BLANK} isNew catalog={catalog} />;
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <p className="text-[13px] text-muted-foreground">
          <Link href="/ajustes/informes" className="underline-offset-4 hover:underline">
            Informes
          </Link>{" "}
          / Nuevo
        </p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.025em]">Nuevo informe</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Añade elementos, colócalos y elige qué métrica enseña cada uno. Mira la vista previa con datos reales antes de guardar.
        </p>
      </header>
      <Suspense fallback={<div className="h-[32rem] animate-pulse rounded-xl bg-muted" />}>
        <Editor />
      </Suspense>
    </div>
  );
}
