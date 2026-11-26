import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { RuleActions, RuleForm } from "@/components/bi-plus/rule-forms";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getFiscal } from "@/lib/bi-plus";
import { OBLIGATION_STATE_LABELS, RULE_STATUS_LABELS, TAX_LABELS, TERRITORY_LABELS } from "@/lib/bi-plus-labels";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Fiscalidad" };

async function Fiscal({ search }: { search: Promise<{ empresa?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const wanted = Number.parseInt(params.empresa ?? "", 10);
  const loaded = await attempt(getFiscal(user.tenantId, Number.isInteger(wanted) && wanted >= 0 ? wanted : undefined));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/fiscalidad" />;
  const { empresas, empresa, perfil: ajustes, obligaciones, reglas } = loaded.data;
  const sentidino = can(user.role, "fiscal.verificar_regla");
  return (
    <div className="grid min-w-0 gap-10 [&>*]:min-w-0">
      {empresas.length > 1 && empresa ? (
        <form method="get" className="flex items-end gap-2">
          <label className="grid gap-1 text-[13px] font-medium">
            Empresa
            <select name="empresa" defaultValue={empresa.id} className="h-9 rounded-md border border-input bg-card px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
              {empresas.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.nombre}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="h-9 cursor-pointer rounded-md border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
            Ver
          </button>
        </form>
      ) : null}
      {empresa === null ? (
        <Alert>
          <AlertTitle>Todavía no hay empresas</AlertTitle>
          <AlertDescription>El perfil fiscal es de cada empresa de Odoo. Sincroniza primero.</AlertDescription>
        </Alert>
      ) : ajustes.territorio === null ? (
        <Alert>
          <AlertTitle>Falta indicar el territorio fiscal de {empresa.nombre}</AlertTitle>
          <AlertDescription>
            Sin territorio no se evalúa ninguna regla: todo queda en revisión humana.{" "}
            {can(user.role, "fiscal.configurar") ? (
              <Link href="/ajustes/fiscalidad" className="font-medium text-foreground underline underline-offset-4">
                Indicarlo en Ajustes
              </Link>
            ) : (
              "Pídeselo a un administrador."
            )}
          </AlertDescription>
        </Alert>
      ) : (
        <p className="text-[13px] text-muted-foreground">
          {empresa.nombre}. Territorio fiscal: {TERRITORY_LABELS[ajustes.territorio]}
          {ajustes.vigente_desde ? `, vigente desde el ${formatDate(ajustes.vigente_desde)}` : ""}.
        </p>
      )}

      {empresa ? (
        <p className="text-sm">
          <Link href={`/bi-plus/fiscalidad/parametros?empresa=${empresa.id}`} className="font-medium text-foreground underline underline-offset-4 hover:no-underline">
            Ver los parámetros fiscales (tipos y porcentajes)
          </Link>
          {" · "}
          <Link href={`/bi-plus/fiscalidad/declaraciones?empresa=${empresa.id}`} className="font-medium text-foreground underline underline-offset-4 hover:no-underline">
            Declaraciones presentadas
          </Link>
          {" · "}
          <Link href={`/bi-plus/fiscalidad/sociedades?empresa=${empresa.id}`} className="font-medium text-foreground underline underline-offset-4 hover:no-underline">
            Impuesto sobre sociedades
          </Link>
          {" · "}
          <Link href={`/bi-plus/fiscalidad/deuda?empresa=${empresa.id}`} className="font-medium text-foreground underline underline-offset-4 hover:no-underline">
            Deuda y pagos
          </Link>
        </p>
      ) : null}

      <section aria-labelledby="matriz" className="grid gap-3">
        <SectionTitle id="matriz" title="Obligaciones" lead="Estado de cada obligación según el territorio y las reglas verificadas. Sin declaración cargada nunca se marca cumplimiento ni se muestra una fecha límite." />
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[820px] text-sm">
            <caption className="sr-only">Obligaciones fiscales y su estado</caption>
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-4 py-2 font-medium">Obligación</th>
                <th scope="col" className="px-4 py-2 font-medium">Estado</th>
                <th scope="col" className="px-4 py-2 font-medium">Declaración</th>
                <th scope="col" className="px-4 py-2 font-medium">Fecha límite</th>
              </tr>
            </thead>
            <tbody>
              {obligaciones.map((item) => (
                <tr key={item.id} className="border-b align-top last:border-0">
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    {item.nombre}
                    <span className="block text-xs font-normal text-muted-foreground">{item.motivo}</span>
                  </th>
                  <td className="px-4 py-3">
                    {OBLIGATION_STATE_LABELS[item.estado]}
                    {item.reglas.length ? <span className="block text-xs text-muted-foreground">{item.reglas.join(", ")}</span> : null}
                  </td>
                  <td className="px-4 py-3">No cargada</td>
                  <td className="px-4 py-3 text-muted-foreground">No verificada</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[13px] text-muted-foreground">
          El control F01 (IVA repercutido contra la cuenta 477) compara cada factura con su contabilidad; no concilia con ninguna declaración porque no hay declaraciones cargadas. Esto es control preventivo: no presenta
          declaraciones ni sustituye al asesor.
        </p>
      </section>

      <section aria-labelledby="reglas" className="grid gap-3">
        <SectionTitle id="reglas" title="Reglas normativas" lead="Solo una regla verificada (con base legal, fuente oficial, artículo, vigencia, revisor y fecha) puede activar un cálculo jurídico. Una regla fuera de vigencia no se aplica." />
        {reglas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Todavía no hay ninguna regla registrada: ninguna se ha verificado, así que ningún cálculo jurídico está activo.</p>
        ) : (
          <div className="grid gap-3">
            {reglas.map((rule) => (
              <article key={rule.id} className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold">
                    {rule.regla} <span className="font-normal text-muted-foreground">v{rule.version}</span>
                  </h3>
                  <span className="text-xs font-medium">{RULE_STATUS_LABELS[rule.estado]}</span>
                </header>
                <p className="text-muted-foreground">
                  {TAX_LABELS[rule.impuesto]} · {TERRITORY_LABELS[rule.jurisdiccion]} · {rule.base_legal ?? "sin base legal"} · {rule.articulo ?? "sin artículo"}
                </p>
                <p className="text-muted-foreground">
                  {rule.vigente_desde ? `En vigor desde ${formatDate(rule.vigente_desde)}` : "Sin fecha de entrada en vigor"}
                  {rule.vigente_hasta ? ` hasta ${formatDate(rule.vigente_hasta)}` : ""}
                  {rule.fecha_publicacion ? ` · publicada el ${formatDate(rule.fecha_publicacion)}` : ""}
                </p>
                {rule.url_oficial ? (
                  <p>
                    <a href={rule.url_oficial} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                      Fuente oficial
                    </a>
                  </p>
                ) : null}
                {rule.revisor ? <p className="text-muted-foreground">Revisor: {rule.revisor}{rule.aprobada ? `, aprobada el ${formatDate(rule.aprobada)}` : ""}.</p> : null}
                {sentidino ? <RuleActions id={rule.id} status={rule.estado} /> : null}
              </article>
            ))}
          </div>
        )}
        {sentidino ? (
          <section aria-labelledby="nueva-regla" className="grid gap-3 rounded-xl border bg-card p-5">
            <h3 id="nueva-regla" className="text-sm font-semibold">
              Nueva regla (borrador)
            </h3>
            <RuleForm />
          </section>
        ) : (
          <p className="text-[13px] text-muted-foreground">Las reglas las registra y verifica Sentidiño con un revisor profesional.</p>
        )}
      </section>
    </div>
  );
}

export default function Page({ searchParams }: { searchParams: Promise<{ empresa?: string }> }) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Fiscalidad"
        lead="Control preventivo de coherencia contable-fiscal según el territorio del cliente y reglas verificadas. No presenta declaraciones ni es asesoramiento vinculante."
      />
      <Suspense fallback={<DashboardSkeleton />}>
        <Fiscal search={searchParams} />
      </Suspense>
    </div>
  );
}
