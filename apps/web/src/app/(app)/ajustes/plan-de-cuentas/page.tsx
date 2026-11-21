import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EngineError } from "@/lib/engine";
import { formatAmount, formatDateTime } from "@/lib/format";
import {
  getAccountMapping,
  queryMetrics,
  type AccountMapping,
  type QueryResult,
} from "@/lib/metrics";
import { requireRole } from "@/lib/session";

import { AccountsTable } from "./accounts-table";

export const metadata: Metadata = { title: "Plan de cuentas" };

/** Cuenta de resultados de comprobación: métricas del catálogo, en el orden del informe. */
const STATEMENT: { id: string; total?: boolean; subtract?: boolean }[] = [
  { id: "ingresos" },
  { id: "otros_ingresos" },
  { id: "coste_ventas", subtract: true },
  { id: "margen_bruto", total: true },
  { id: "gastos_personal", subtract: true },
  { id: "otros_gastos_explotacion", subtract: true },
  { id: "ebitda", total: true },
  { id: "amortizaciones", subtract: true },
  { id: "resultado_explotacion", total: true },
  { id: "resultado_financiero" },
  { id: "otros_resultados" },
  { id: "resultado_antes_impuestos", total: true },
  { id: "impuesto_beneficios", subtract: true },
  { id: "resultado_neto", total: true },
];

function Statement({ year, result }: { year: number; result: QueryResult }) {
  const values = result.filas[0]?.valores ?? {};
  const { metadatos } = result;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-3">
          Cuenta de resultados de {year}
          <span className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`/ajustes/plan-de-cuentas?ejercicio=${year - 1}`}>← {year - 1}</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/ajustes/plan-de-cuentas?ejercicio=${year + 1}`}>{year + 1} →</Link>
            </Button>
          </span>
        </CardTitle>
        <CardDescription>
          Compárala con el informe de Pérdidas y ganancias de Odoo para el mismo año. El resultado
          neto debe coincidir; si no, alguna cuenta está asignada a una línea que no le
          corresponde.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <table className="tabular w-full max-w-xl text-sm">
          <tbody>
            {STATEMENT.map((line) => {
              const value = values[line.id];
              return (
                <tr key={line.id} className={line.total ? "border-y font-semibold" : ""}>
                  <td className="py-1.5 pr-4">
                    {line.subtract ? "− " : ""}
                    {metadatos.metricas[line.id]?.nombre ?? line.id}
                  </td>
                  <td className="py-1.5 text-right">
                    {value === null || value === undefined ? "—" : `${formatAmount(value)} €`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-sm text-muted-foreground">
          Solo asientos contabilizados, de todas las empresas.{" "}
          {metadatos.ultima_sincronizacion
            ? `Datos de la sincronización del ${formatDateTime(metadatos.ultima_sincronizacion)}.`
            : "Todavía no se ha sincronizado."}
        </p>
        {metadatos.fiable ? null : (
          <Alert variant="destructive">
            <AlertTitle>La última prueba de cuadre no coincide con Odoo</AlertTitle>
            <AlertDescription>
              Estas cifras pueden no ser fiables. Revisa la pantalla Datos.
            </AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  );
}

async function Content({ searchParams }: { searchParams: PageProps<"/ajustes/plan-de-cuentas">["searchParams"] }) {
  const user = await requireRole("cliente_admin");
  const requested = Number((await searchParams).ejercicio);
  const year =
    Number.isInteger(requested) && requested >= 2000 && requested <= 2100
      ? requested
      : new Date().getFullYear();
  let mapping: AccountMapping;
  let result: QueryResult;
  try {
    [mapping, result] = await Promise.all([
      getAccountMapping(user.tenantId),
      queryMetrics(user.tenantId, {
        metricas: STATEMENT.map((line) => line.id),
        periodo: { desde: `${year}-01-01`, hasta: `${year}-12-31` },
      }),
    ]);
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
    return (
      <Alert variant="destructive" role="alert">
        <AlertTitle>{error.message}</AlertTitle>
        <AlertDescription>
          No se puede consultar el plan de cuentas. Revisa la página Estado.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <>
      <Statement year={year} result={result} />
      <Card>
        <CardHeader>
          <CardTitle>Asignación de cuentas</CardTitle>
          <CardDescription>
            Cada cuenta contable pertenece a una línea de informe. La asignación inicial sigue el
            Plan General Contable; cámbiala si tu empresa usa alguna cuenta de otra forma. Los
            cambios se aplican a todos los informes al momento.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {mapping.sin_asignar > 0 ? (
            <Alert variant="destructive" role="alert">
              <AlertTitle>{mapping.sin_asignar} cuenta(s) sin línea de informe</AlertTitle>
              <AlertDescription>
                Sus movimientos no aparecen en ningún informe. Marca «Solo sin asignar» para
                verlas.
              </AlertDescription>
            </Alert>
          ) : null}
          {mapping.cuentas.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aún no hay cuentas. Sincroniza los datos de Odoo en la pantalla Datos.
            </p>
          ) : (
            <AccountsTable mapping={mapping} />
          )}
        </CardContent>
      </Card>
    </>
  );
}

export default function ChartOfAccountsPage({ searchParams }: PageProps<"/ajustes/plan-de-cuentas">) {
  return (
    <div className="grid max-w-4xl gap-6 [&>*]:min-w-0">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Plan de cuentas</h1>
        <p className="text-muted-foreground">
          Cómo se agrupan las cuentas contables en las líneas de los informes.
        </p>
      </div>
      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Cargando" />
        }
      >
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}
