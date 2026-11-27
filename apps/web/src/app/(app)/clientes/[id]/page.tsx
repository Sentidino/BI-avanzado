import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getClientSummary } from "@/lib/clients";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Cliente" };

async function Client({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const user = await getCurrentUser();
  const loaded = await attempt(getClientSummary(user.tenantId, id));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/clientes/buscar" />;
  if (loaded.data === null) notFound();
  const client = loaded.data;
  return (
    <div className="grid gap-6">
      <PageHeader title={client.nombre} lead={`${client.nif ? `NIF ${client.nif}. ` : ""}${client.facturas} ${client.facturas === 1 ? "factura" : "facturas"}${client.ultima_factura ? `, la última el ${formatDate(client.ultima_factura)}` : ""}.`} />
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-muted-foreground">Facturación, últimos 12 meses (sin impuestos)</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(client.facturacion_12m)}</dd>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <dt className="text-muted-foreground">Pendiente de cobro</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums">{formatEurosExact(client.pendiente)}</dd>
        </div>
      </dl>
      <Alert>
        <AlertTitle>El informe detallado llega en la siguiente entrega</AlertTitle>
        <AlertDescription>Aquí irán la evolución de la facturación, la antigüedad de lo pendiente, los cobros, los productos y el margen con su cobertura de coste.</AlertDescription>
      </Alert>
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="grid gap-4">
      <Link href="/clientes/buscar" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        ← Buscar otro cliente
      </Link>
      <Suspense fallback={<DashboardSkeleton />}>
        <Client params={params} />
      </Suspense>
    </div>
  );
}
