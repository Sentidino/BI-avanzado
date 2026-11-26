import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { RuleActions, RuleForm } from "@/components/bi-plus/rule-forms";
import { DashboardError, DashboardSkeleton, PageHeader, SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getApplicability, getFiscal, getFiscalSummary } from "@/lib/bi-plus";
import { OBLIGATION_STATE_LABELS, RULE_STATUS_LABELS, TAX_LABELS, TERRITORY_LABELS } from "@/lib/bi-plus-labels";
import { can } from "@/lib/capabilities";
import { attempt } from "@/lib/engine";
import { formatDate, formatEurosExact } from "@/lib/format";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "Fiscalidad" };

const CONTROL_STATES = { conforme: "Conforme", incidencia: "Con incidencia", revision: "En revisión", no_probado: "No probado", no_aplica: "No aplica", sin_ejecutar: "Sin ejecutar" } as const;
const PERIODS: Record<string, string> = { "1T": "1.er trimestre", "2T": "2.º trimestre", "3T": "3.er trimestre", "4T": "4.º trimestre", "0A": "Anual", "1P": "1.er pago fraccionado", "2P": "2.º pago fraccionado", "3P": "3.er pago fraccionado" };
const periodLabel = (value: string) => PERIODS[value] ?? `Mes ${Number(value)}`;
const DEBT_STATES = { saldada: "Saldada", pendiente: "Con saldo pendiente", exceso: "Pagado de más", sin_deuda: "Sin deuda a ingresar" } as const;

const SIGNAL_LEVELS = { alto: "Revisar", aviso: "Aviso", info: "Información" } as const;

/** Pistas de aplicabilidad: lo que muestran los datos de Odoo frente al territorio indicado. */
async function Applicability({ empresa }: { empresa: number }) {
  const user = await getCurrentUser();
  const loaded = await attempt(getApplicability(user.tenantId, empresa));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/fiscalidad" />;
  const data = loaded.data;
  if (data.empresa === null) return null;
  return (
    <section aria-labelledby="aplicabilidad" className="grid gap-4">
      <SectionTitle id="aplicabilidad" title="¿Encaja el perfil con tus datos?" lead="Contrasta el territorio indicado con los impuestos que usan los apuntes publicados de los últimos dos años. Son pistas por el nombre de los impuestos de Odoo: no cambian nada y decide una persona." />
      {data.senales.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No hay señales: los impuestos usados no contradicen el territorio indicado.</p>
      ) : (
        <ul className="grid gap-2">
          {data.senales.map((signal) => (
            <li key={signal.codigo} className="rounded-xl border bg-card p-4 text-[13px]">
              <p className="font-medium">
                <span className="mr-2 rounded-full border px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{SIGNAL_LEVELS[signal.nivel]}</span>
                {signal.titulo}
              </p>
              <p className="mt-1 text-muted-foreground">{signal.detalle}</p>
              {signal.evidencia.length > 0 ? (
                <ul className="mt-2 grid gap-0.5 text-muted-foreground">
                  {signal.evidencia.slice(0, 3).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="text-[13px] text-muted-foreground">Sector: {data.sector.motivo}</p>
    </section>
  );
}

/** Situación del ejercicio: lo que hay, cómo van los controles y, sobre todo, lo que falta para concluir. */
async function Summary({ empresa, ejercicio }: { empresa?: number; ejercicio?: number }) {
  const user = await getCurrentUser();
  const loaded = await attempt(getFiscalSummary(user.tenantId, empresa, ejercicio));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/bi-plus/fiscalidad" />;
  const data = loaded.data;
  if (data.empresa === null) return null;
  return (
    <section aria-labelledby="situacion" className="grid gap-5">
      <SectionTitle id="situacion" title={`Situación fiscal de ${data.empresa.nombre}, ejercicio ${data.ejercicio}`} lead="Lo que hay cargado, cómo van los controles fiscales y qué falta para poder concluir. Un control sin probar no es un control aprobado." />
      {data.faltan.length > 0 ? (
        <Alert>
          <AlertTitle>Qué falta para poder concluir</AlertTitle>
          <AlertDescription>
            <ul className="mt-1 grid gap-1.5">
              {data.faltan.map((item) => (
                <li key={item.id}>
                  {item.texto}{" "}
                  <Link href={item.enlace} className="font-medium text-foreground underline underline-offset-4">
                    Resolverlo
                  </Link>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : (
        <p className="text-sm text-muted-foreground">No falta ningún dato para evaluar los controles fiscales de este ejercicio.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {data.controles.map((control) => (
          <div key={control.regla} className="rounded-xl border bg-card p-4 text-sm">
            <p className="font-semibold">{control.regla}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{control.nombre ?? "Sin ejecutar"}</p>
            <p className="mt-2 font-medium">{CONTROL_STATES[control.estado]}</p>
            {control.hallazgos_abiertos > 0 ? (
              <p className="text-[13px]">
                {control.hallazgos_abiertos} hallazgo(s) abierto(s), {formatEurosExact(control.importe_abierto)} observados.{" "}
                <Link href={`/bi-plus/hallazgos?regla=${control.regla}`} className="font-medium text-foreground underline underline-offset-4">
                  Ver
                </Link>
              </p>
            ) : null}
            {control.motivo ? <p className="mt-1 text-xs text-muted-foreground">{control.motivo}</p> : null}
          </div>
        ))}
      </div>
      {data.periodos.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full min-w-[700px] text-sm">
            <caption className="sr-only">Declaraciones y deuda por periodo</caption>
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="px-4 py-2 font-medium">Modelo y periodo</th>
                <th scope="col" className="px-4 py-2 font-medium">Declaración que vale</th>
                <th scope="col" className="px-4 py-2 font-medium">Deuda</th>
              </tr>
            </thead>
            <tbody>
              {data.periodos.map((period) => (
                <tr key={`${period.modelo}-${period.periodo}`} className="border-b align-top last:border-0">
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    Modelo {period.modelo} · {periodLabel(period.periodo)}
                  </th>
                  <td className="px-4 py-3">{period.declaracion ? `${period.declaracion.tipo === "original" ? "Original" : period.declaracion.tipo === "sustitutiva" ? "Sustitutiva" : "Complementaria"} presentada el ${formatDate(period.declaracion.fecha_presentacion)}` : "Todas anuladas"}</td>
                  <td className="px-4 py-3">
                    {period.deuda ? (
                      <>
                        {DEBT_STATES[period.deuda.estado]}
                        {period.deuda.saldo !== null && period.deuda.estado === "pendiente" ? `: ${formatEurosExact(period.deuda.saldo)}` : ""}
                        {Number(period.deuda.pendiente_de_acreditar) > 0 ? <span className="block text-xs text-muted-foreground">Pendiente de acreditar: {formatEurosExact(period.deuda.pendiente_de_acreditar)}</span> : null}
                      </>
                    ) : (
                      <span className="text-muted-foreground">Lo declarado a ingresar es desconocido</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {data.nota ? <p className="max-w-[75ch] text-[13px] text-muted-foreground">{data.nota}</p> : null}
    </section>
  );
}

async function Fiscal({ search }: { search: Promise<{ empresa?: string; ejercicio?: string }> }) {
  const params = await search;
  const user = await getCurrentUser();
  const wanted = Number.parseInt(params.empresa ?? "", 10);
  const wantedYear = Number.parseInt(params.ejercicio ?? "", 10);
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
      {empresa ? <Summary empresa={empresa.id} ejercicio={Number.isInteger(wantedYear) && wantedYear >= 2000 && wantedYear <= 2100 ? wantedYear : undefined} /> : null}
      {empresa ? (
        <Suspense fallback={<DashboardSkeleton />}>
          <Applicability empresa={empresa.id} />
        </Suspense>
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

export default function Page({ searchParams }: { searchParams: Promise<{ empresa?: string; ejercicio?: string }> }) {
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
