import { Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { SubscriptionBadge } from "@/components/clientes/subscription-badge";
import { DashboardError, DashboardSkeleton, PageHeader } from "@/components/dashboard/states";
import { Button } from "@/components/ui/button";
import { searchClients } from "@/lib/clients";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Buscar un cliente" };

const field = "h-10 w-full rounded-md border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

async function Results({ search }: { search: PageProps<"/clientes/buscar">["searchParams"] }) {
  const raw = await search;
  const query = (Array.isArray(raw.q) ? raw.q[0] : raw.q)?.trim().slice(0, 80) ?? "";
  const user = await getCurrentUser();
  const loaded = await attempt(searchClients(user.tenantId, query, 20));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/clientes/buscar" />;
  const data = loaded.data;
  return (
    <div className="grid gap-4">
      <form action="/clientes/buscar" method="get" role="search" aria-label="Buscar un cliente" className="flex flex-wrap items-end gap-3">
        <label className="grid min-w-64 flex-1 gap-1 text-[13px] font-medium">
          Nombre o NIF del cliente
          <input name="q" type="search" defaultValue={query} maxLength={80} autoFocus autoComplete="off" placeholder="Por ejemplo: panadería, o B70555461" className={field} />
        </label>
        <Button type="submit" className="h-10">
          <Search aria-hidden className="size-4" />
          Buscar
        </Button>
      </form>
      <p role="status" className="text-[13px] text-muted-foreground">
        {query === "" ? "Los clientes que más han facturado en los últimos 12 meses." : data.total === 0 ? `Ningún cliente con facturas encaja con «${query}».` : `${data.total} ${data.total === 1 ? "cliente encaja" : "clientes encajan"} con «${query}»${data.total > data.clientes.length ? `; se muestran los ${data.clientes.length} primeros` : ""}.`}
      </p>
      {data.clientes.length > 0 ? (
        <ul className="grid gap-2">
          {data.clientes.map((client) => (
            <li key={client.id}>
              <Link href={`/clientes/${client.id}`} className="press grid gap-1 rounded-xl border bg-card p-4 outline-none transition-colors hover:border-ring/60 focus-visible:ring-3 focus-visible:ring-ring/50 sm:grid-cols-[1fr_auto] sm:items-center">
                <span>
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    <span data-nombre>{client.nombre}</span>
                    {client.suscripciones.activas > 0 ? (
                      <SubscriptionBadge>
                        {client.suscripciones.activas} {client.suscripciones.activas === 1 ? "suscripción activa" : "suscripciones activas"}
                      </SubscriptionBadge>
                    ) : null}
                  </span>
                  <span className="block text-[13px] text-muted-foreground">
                    {client.nif ? `NIF ${client.nif} · ` : ""}
                    {client.facturas} {client.facturas === 1 ? "factura" : "facturas"}
                    {client.ultima_factura ? ` · última el ${formatDate(client.ultima_factura)}` : ""}
                  </span>
                </span>
                <span className="text-[13px] tabular-nums sm:text-right">
                  <span className="block">{formatEurosExact(client.facturacion_12m)} en 12 meses</span>
                  {client.suscripciones.activas > 0 || Number(client.suscripciones.facturacion_12m) !== 0 ? (
                    <span className="block text-primary">
                      de ellos {formatEurosExact(client.suscripciones.facturacion_12m)} por suscripción
                      {client.suscripciones.activas > 0 ? ` · ${formatEurosExact(client.suscripciones.mrr)} al mes` : ""}
                    </span>
                  ) : null}
                  <span className="block text-muted-foreground">{formatEurosExact(client.pendiente)} pendiente de cobro</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-[13px] text-muted-foreground">{data.nota}</p>
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/clientes/buscar">) {
  return (
    <div className="grid gap-6">
      <PageHeader title="Buscar un cliente" lead="Elige un cliente para ver su informe detallado: qué factura, qué debe y cómo paga." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Results search={searchParams} />
      </Suspense>
    </div>
  );
}
