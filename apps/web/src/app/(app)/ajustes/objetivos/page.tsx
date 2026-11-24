import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { attempt, engineFetch } from "@/lib/engine";
import { todayInMadrid } from "@/lib/periods";
import { requireRole } from "@/lib/session";
import { COMPANY, listTargets } from "@/lib/targets";
import { formatAmountInput, monthsOf } from "@/lib/targets-format";

import { TargetsForm } from "./form";

export const metadata: Metadata = { title: "Objetivos" };

/** Comerciales de Odoo con pedidos, facturas o clientes asignados. */
async function salespeople(tenantId: string): Promise<{ id: number; nombre: string }[]> {
  const loaded = await attempt(engineFetch("/reports/salespeople", { tenantId }));
  if (!loaded.ok || !Array.isArray(loaded.data)) return [];
  return (loaded.data as { id: unknown; nombre: unknown }[]).flatMap((value) =>
    typeof value.id === "number" && typeof value.nombre === "string" ? [{ id: value.id, nombre: value.nombre }] : [],
  );
}

async function Targets({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireRole("cliente_admin");
  const current = Number(todayInMadrid().slice(0, 4));
  const asked = Number((await searchParams).anio);
  const year = Number.isInteger(asked) && asked >= current - 5 && asked <= current + 2 ? asked : current;
  const [people, targets] = await Promise.all([salespeople(user.tenantId), listTargets(user.tenantId, year)]);
  const months = monthsOf(year);
  // Comerciales con objetivos guardados aunque ya no aparezcan en Odoo: no se pierden.
  const known = new Set(people.map((person) => person.id));
  const orphans = Object.keys(targets)
    .map(Number)
    .filter((id) => id !== COMPANY && !known.has(id))
    .map((id) => ({ id, nombre: `Comercial n.º ${id}` }));
  const rows = [{ id: COMPANY, nombre: "Toda la empresa" }, ...people, ...orphans];
  const initial: Record<string, string> = {};
  for (const [person, byMonth] of Object.entries(targets)) {
    for (const [month, amount] of Object.entries(byMonth)) initial[`t:${person}:${month}`] = formatAmountInput(amount);
  }
  return (
    <div className="grid gap-4">
      <nav aria-label="Año" className="flex items-center gap-2">
        {[current - 1, current, current + 1].map((option) => (
          <Button key={option} size="sm" variant={option === year ? "secondary" : "ghost"} asChild>
            <Link href={`/ajustes/objetivos?anio=${option}`} aria-current={option === year ? "page" : undefined}>
              {option}
            </Link>
          </Button>
        ))}
      </nav>
      <TargetsForm key={year} year={year} months={months} people={rows} initial={initial} />
      {people.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Todavía no hay comerciales que elegir: aparecen tras sincronizar pedidos, facturas o clientes con comercial asignado
          en Odoo. Mientras, puedes fijar el objetivo de toda la empresa.
        </p>
      ) : null}
    </div>
  );
}

export default function Page({ searchParams }: PageProps<"/ajustes/objetivos">) {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Objetivos de contratación</h1>
        <p className="mt-2 max-w-[70ch] text-muted-foreground">
          Lo que cada comercial debe contratar cada mes, sin IVA: pedidos confirmados por fecha de confirmación. Sirve para
          medir cumplimiento, cobertura y déficit en el CRM. Una casilla vacía es «sin objetivo», no cero: entonces el
          cumplimiento sale como «No evaluable».
        </p>
      </header>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Targets searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
