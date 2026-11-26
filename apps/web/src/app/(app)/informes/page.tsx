import { ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { hasRole } from "@/lib/roles";
import { listReports } from "@/lib/reports/store";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Informes" };

/** Informes con cálculo propio en el motor. No son configuración: se mantienen con el producto. */
const BUILT_IN = [
  {
    href: "/informes/perdidas-y-ganancias",
    titulo: "Pérdidas y ganancias",
    descripcion: "Resumen e informe detallado de la cuenta de resultados, con análisis de un experto si se lo preguntas al asistente.",
  },
  {
    href: "/informes/flujo-de-caja-libre",
    titulo: "Flujo de caja libre",
    descripcion: "Cuánta caja genera de verdad el negocio, dónde se queda por el camino y qué pasará en los próximos doce meses.",
  },
  {
    href: "/informes/facturas-pendientes",
    titulo: "Facturas pendientes",
    descripcion: "Qué falta por cobrar y por pagar, cuánto está ya vencido y con quién, con enlace a cada factura en Odoo.",
  },
];

function Card({ href, titulo, descripcion, nota }: { href: string; titulo: string; descripcion: string; nota?: string }) {
  return (
    <li>
      <Link
        href={href}
        className="press group flex h-full flex-col rounded-xl border bg-card p-5 transition-colors outline-none hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="text-base font-semibold tracking-tight">{titulo}</span>
          <ArrowUpRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-foreground" />
        </span>
        <span className="mt-1.5 text-sm text-muted-foreground">{descripcion}</span>
        {nota ? <span className="mt-auto pt-3 text-[13px] text-muted-foreground">{nota}</span> : null}
      </Link>
    </li>
  );
}

async function Custom() {
  const user = await getCurrentUser();
  const reports = (await listReports(user.tenantId)).filter((report) => !report.dePartida && hasRole(user.role, report.acceso));
  const admin = hasRole(user.role, "cliente_admin");
  return (
    <section aria-labelledby="propios" className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="propios" className="text-xl font-semibold tracking-tight">Informes propios</h2>
          <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">Los que se han preparado para vuestra empresa.</p>
        </div>
        {admin ? (
          <Button asChild size="sm" variant="outline">
            <Link href="/ajustes/informes">Gestionar informes</Link>
          </Button>
        ) : null}
      </div>
      {reports.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {reports.map((report) => (
            <Card
              key={report.slug}
              href={`/informes/${report.slug}`}
              titulo={report.titulo}
              descripcion={report.descripcion}
              nota={`${report.elementos} elementos`}
            />
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
          Todavía no hay informes propios.{" "}
          {admin ? "Puedes importar uno en Ajustes > Informes." : "Pide a un administrador que añada el que necesites."}
        </p>
      )}
    </section>
  );
}

export default function Page() {
  return (
    <div className="grid gap-8">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Informes</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          Análisis a fondo de un tema concreto. Los paneles del menú dan la foto general; estos responden a una pregunta.
        </p>
      </header>
      <section aria-labelledby="analisis" className="grid gap-3">
        <h2 id="analisis" className="text-xl font-semibold tracking-tight">Análisis</h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {BUILT_IN.map((item) => (
            <Card key={item.href} {...item} />
          ))}
        </ul>
      </section>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-muted" />}>
        <Custom />
      </Suspense>
    </div>
  );
}
