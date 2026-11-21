import Link from "next/link";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export function DashboardSkeleton() {
  return (
    <div className="grid gap-6" aria-busy="true" aria-label="Calculando las cifras">
      <div className="h-9 w-full max-w-2xl animate-pulse rounded-lg bg-muted" />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-40 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="h-96 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

/** Error con una acción: volver a intentarlo o ir a comprobar el estado. */
export function DashboardError({ message, retryHref }: { message: string; retryHref: string }) {
  return (
    <Alert variant="destructive">
      <AlertTitle>No se han podido calcular las cifras</AlertTitle>
      <AlertDescription>
        <p>{message}</p>
        <div className="mt-3 flex gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href={retryHref}>Reintentar</Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href="/estado">Ver el estado del servicio</Link>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

export function DashboardEmpty() {
  return (
    <Alert>
      <AlertTitle>Todavía no hay datos que mostrar</AlertTitle>
      <AlertDescription>
        Conecta Odoo y lanza la primera sincronización en Ajustes &gt; Datos. Si ya lo has hecho, prueba
        con otro periodo: puede que en este no haya asientos contabilizados.
      </AlertDescription>
    </Alert>
  );
}

export function PageHeader({ title, lead }: { title: string; lead: string }) {
  return (
    <header>
      <h1 className="text-3xl font-semibold tracking-[-0.025em]">{title}</h1>
      <p className="mt-2 max-w-[68ch] text-muted-foreground">{lead}</p>
    </header>
  );
}

export function SectionTitle({ id, title, lead }: { id?: string; title: string; lead?: string }) {
  return (
    <div id={id} className="scroll-mt-40">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {lead ? <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">{lead}</p> : null}
    </div>
  );
}
