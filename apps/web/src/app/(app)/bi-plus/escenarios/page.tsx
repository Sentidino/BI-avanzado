import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { BaseForm, ScenarioForm } from "@/components/bi-plus/scenario-forms";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getFiscal, listScenarioBases, listScenarios } from "@/lib/bi-plus";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Escenarios" };

async function Scenarios() {
  const user = await getCurrentUser();
  const [bases, scenarios, fiscal] = await Promise.all([attempt(listScenarioBases(user.tenantId)), attempt(listScenarios(user.tenantId)), attempt(getFiscal(user.tenantId))]);
  if (!bases.ok) return <DashboardError message={bases.error} retryHref="/bi-plus/escenarios" />;
  if (!scenarios.ok) return <DashboardError message={scenarios.error} retryHref="/bi-plus/escenarios" />;
  const canCreate = can(user.role, "escenarios.crear");
  const companies = fiscal.ok ? fiscal.data.empresas : [];
  return (
    <div className="grid gap-8">
      <Alert>
        <AlertTitle>SIMULACIÓN — NO REAL</AlertTitle>
        <AlertDescription>
          Un escenario proyecta una empresa real a partir de una base congelada. No es un dato real ni una previsión estadística, y ningún supuesto cambia tus datos ni Odoo.
        </AlertDescription>
      </Alert>

      <section aria-labelledby="escenarios-lista" className="grid gap-3">
        <SectionTitle id="escenarios-lista" title="Tus escenarios" lead="Cada uno parte de una base congelada y guarda sus supuestos, el hash de las entradas y sus resultados." />
        {scenarios.data.escenarios.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Todavía no hay escenarios. Congela una base y crea el primero.</p>
        ) : (
          <form action="/bi-plus/escenarios/comparar" method="get" aria-label="Comparar escenarios" className="grid gap-3">
            <ul className="grid gap-2">
              {scenarios.data.escenarios.map((item) => (
                <li key={item.id} className="flex items-center gap-3 rounded-xl border bg-card p-4 text-sm">
                  <input type="checkbox" name="ref" value={item.id} aria-label={`Comparar ${item.nombre}`} className="size-4" />
                  <span>
                    <Link href={`/bi-plus/escenarios/${item.id}`} className="font-medium underline underline-offset-4">
                      {item.nombre}
                    </Link>
                    <span className="ml-2 text-muted-foreground">
                      versión {item.version} · base «{item.base.nombre}» (corte {formatDate(item.base.corte)})
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-3">
              <button type="submit" className="h-9 cursor-pointer rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
                Comparar los marcados
              </button>
              <span className="text-[13px] text-muted-foreground">De 2 a 3 escenarios de la misma base; se compara su última versión.</span>
            </div>
          </form>
        )}
      </section>

      {canCreate ? (
        <section aria-labelledby="nuevo-escenario" className="grid gap-3 rounded-xl border bg-card p-5">
          <SectionTitle id="nuevo-escenario" title="Nuevo escenario" lead="Los supuestos que dejes vacíos toman el valor histórico de la base. Con ventas nulas en los tres últimos meses de la base no hay ritmo del que partir." />
          {bases.data.bases.length === 0 ? <p className="text-[13px] text-muted-foreground">Primero congela una base.</p> : <ScenarioForm bases={bases.data.bases.map((b) => ({ id: b.id, nombre: b.nombre, corte: formatDate(b.corte) }))} />}
        </section>
      ) : null}

      <section aria-labelledby="bases" className="grid gap-3">
        <SectionTitle id="bases" title="Bases congeladas" lead="Histórico mensual de resultados y balance de apertura, tomados del libro publicado. Una base no se modifica: si cambian los datos, se congela otra. Para congelarla el libro tiene que cuadrar y toda cuenta con saldo debe tener línea en el Plan de cuentas." />
        {bases.data.bases.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No hay bases.</p>
        ) : (
          <ul className="grid gap-2">
            {bases.data.bases.map((item) => (
              <li key={item.id} className="rounded-xl border bg-card p-4 text-[13px]">
                <span className="font-medium">{item.nombre}</span>
                <span className="ml-2 text-muted-foreground">
                  corte {formatDate(item.corte)} · {item.moneda ?? "moneda sin indicar"} · huella {item.hash.slice(0, 12)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {canCreate ? (
          companies.length > 0 ? (
            <div className="rounded-xl border bg-card p-5">
              <BaseForm empresas={companies} />
            </div>
          ) : (
            <p className="text-[13px] text-muted-foreground">Todavía no hay empresas: sincroniza con Odoo.</p>
          )
        ) : null}
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Escenarios" lead="Simula decisiones sobre una base real congelada: cuenta de resultados, balance y caja enlazados, que cuadran al céntimo." />
      <Suspense fallback={<DashboardSkeleton />}>
        <Scenarios />
      </Suspense>
    </div>
  );
}
