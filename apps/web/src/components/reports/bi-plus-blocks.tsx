import Link from "next/link";

import { ControlStateBadge, NatureBadge, SeverityBadge } from "@/components/bi-plus/badges";
import { ExportButton } from "@/components/dashboard/export-button";
import { NarrativeButton } from "@/components/reports/narrative-button";
import { SectionTitle } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ACTION_STATE_LABELS, CONTROL_STATE_LABELS, FINDING_STATUS_LABELS, FRAMEWORK_LABELS, LEVEL_LABELS, type ControlState, type Framework } from "@/lib/bi-plus-labels";
import type { BiPlusData, BlockResult, Coverage } from "@/lib/reports/bi-plus-blocks";
import type { BiPlusElement } from "@/lib/reports/schema";
import { formatDate, formatDateTime, formatEurosExact } from "@/lib/format";
import type { SheetCell, SheetColumn } from "@/lib/xlsx";

/** Texto fijo del informe sin hallazgos: lo pide la aceptación de 07b. */
export const NO_DIFFERENCES = "Sin diferencias en los controles ejecutados";

const th = "px-3 py-2 font-medium";
const wrap = "overflow-x-auto rounded-xl border bg-card";

export function coverageLine(coverage: Coverage): string {
  if (!coverage.hay_revision) return "Todavía no se ha ejecutado ninguna revisión: no hay controles ejecutados.";
  const missing = coverage.sin_resultado ? `, ${coverage.sin_resultado} sin resultado` : "";
  return `Cobertura: ${coverage.ejecutados} de ${coverage.total} controles ejecutados (${coverage.conformes} conformes, ${coverage.incidencias} con incidencia, ${coverage.revision} en revisión${missing}).`;
}

/** Corte y notas que acompañan a cada Excel: quien lo reciba sabe de qué datos sale. */
function trailer(columns: number, lines: (string | null)[]): SheetCell[][] {
  const pad = (text: string): SheetCell[] => [text, ...Array.from({ length: columns - 1 }, () => null)];
  return [pad(""), ...lines.filter((line): line is string => Boolean(line)).map(pad)];
}

function Export({ name, sheet, columns, rows, lines }: { name: string; sheet: string; columns: SheetColumn[]; rows: SheetCell[][]; lines: (string | null)[] }) {
  return <ExportButton name={name} sheet={sheet} columns={columns} rows={[...rows, ...trailer(columns.length, lines)]} />;
}

function Heading({ element, fallback, lead, action }: { element: BiPlusElement; fallback: string; lead?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <SectionTitle title={element.titulo ?? fallback} lead={element.descripcion ?? lead} />
      {action}
    </div>
  );
}

function CoverageTable({ coverage }: { coverage: Coverage }) {
  if (coverage.reglas.length === 0) return null;
  return (
    <div className={wrap} data-long-table>
      <table className="w-full min-w-[640px] text-sm">
        <caption className="sr-only">Resultado de cada control ejecutado</caption>
        <thead className="text-left text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className={th}>
              Control
            </th>
            <th scope="col" className={th}>
              Resultado
            </th>
            <th scope="col" className={`${th} text-right`}>
              Excepciones
            </th>
            <th scope="col" className={th}>
              Motivo
            </th>
          </tr>
        </thead>
        <tbody>
          {coverage.reglas.map((rule) => (
            <tr key={rule.regla} className="border-b last:border-0">
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <span className="font-medium">{rule.regla}</span> · {rule.nombre}
              </th>
              <td className="px-3 py-2">
                <ControlStateBadge state={rule.estado as ControlState} />
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{rule.excepciones}</td>
              <td className="px-3 py-2 text-muted-foreground">{rule.motivo ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Counts({ coverage }: { coverage: Coverage }) {
  const items: [string, number][] = [
    ["Controles del alcance", coverage.total],
    ["Ejecutados", coverage.ejecutados],
    ["Conformes", coverage.conformes],
    ["Con incidencia", coverage.incidencias],
    ["En revisión", coverage.revision],
    ["Sin resultado", coverage.sin_resultado],
  ];
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
      {items.map(([label, value]) => (
        <div key={label} className="rounded-xl border bg-card p-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Context({ element, data }: { element: BiPlusElement; data: Extract<BiPlusData, { bloque: "contexto" }> }) {
  const items: [string, string][] = [
    ["Corte de datos", data.corte ? formatDate(data.corte) : "Sin sincronización"],
    ["Periodo del informe", `${formatDate(data.periodo.desde)} – ${formatDate(data.periodo.hasta)}`],
    ["Alcance", data.empresa === null ? "Todas las empresas" : `Empresa n.º ${data.empresa}`],
    ["Marco contable", FRAMEWORK_LABELS[data.marco as Framework] ?? data.marco],
    ["Materialidad", formatEurosExact(data.materialidad)],
    ["Versión de las reglas", data.version_reglas ?? "Sin revisión"],
    ["Catálogo de controles", data.version_catalogo === null ? "Sin revisión" : `v${data.version_catalogo}`],
    ["Cuadre al céntimo", data.cuadre_correcto ? "Correcto" : "Pendiente de revisar"],
  ];
  return (
    <section className="grid gap-3" aria-label={element.titulo ?? "Contexto y corte"}>
      <Heading element={element} fallback="Contexto y corte" lead="Con qué datos, desde qué corte y con qué reglas se ha elaborado este informe." />
      <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {items.map(([label, value]) => (
          <div key={label} className="rounded-xl border bg-card p-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="mt-1 font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function CoverageBlock({ element, data }: { element: BiPlusElement; data: Extract<BiPlusData, { bloque: "cobertura" }> }) {
  const c = data.cobertura;
  const columns: SheetColumn[] = [{ label: "Control" }, { label: "Nombre" }, { label: "Resultado" }, { label: "Excepciones", type: "number" }, { label: "Motivo" }];
  const rows = c.reglas.map((rule) => [rule.regla, rule.nombre, CONTROL_STATE_LABELS[rule.estado as ControlState] ?? rule.estado, String(rule.excepciones), rule.motivo]);
  return (
    <section className="grid gap-3" aria-label={element.titulo ?? "Cobertura"} data-bi-plus-block>
      <Heading
        element={element}
        fallback="Cobertura de los controles"
        lead="Qué controles se han ejecutado y con qué resultado. Un control sin resultado no se ha ejecutado."
        action={<Export name={`cobertura-${element.id}`} sheet="Cobertura" columns={columns} rows={rows} lines={[coverageLine(c)]} />}
      />
      <Counts coverage={c} />
      <CoverageTable coverage={c} />
    </section>
  );
}

function Findings({ element, data }: { element: BiPlusElement; data: Extract<BiPlusData, { bloque: "hallazgos" }> }) {
  const columns: SheetColumn[] = [{ label: "Control" }, { label: "Hallazgo" }, { label: "Severidad" }, { label: "Estado" }, { label: "Importe observado", type: "number" }, { label: "Vence", type: "date" }];
  const rows = data.hallazgos.map((item) => [item.regla, item.titulo, item.severidad, FINDING_STATUS_LABELS[item.estado], item.importe_observado, item.vence]);
  return (
    <section className="grid gap-3" aria-label={element.titulo ?? "Hallazgos"} data-bi-plus-block>
      <Heading
        element={element}
        fallback="Hallazgos"
        lead={data.solo_abiertos ? "Hallazgos pendientes de resolver, de más a menos graves." : "Todos los hallazgos, también los ya tratados."}
        action={<Export name={`hallazgos-${element.id}`} sheet="Hallazgos" columns={columns} rows={rows} lines={[coverageLine(data.cobertura), data.total > data.hallazgos.length ? `Se muestran ${data.hallazgos.length} de ${data.total} hallazgos.` : null]} />}
      />
      {data.hallazgos.length === 0 ? (
        <Alert>
          <AlertTitle>{data.cobertura.hay_revision ? NO_DIFFERENCES : "Todavía no hay revisión"}</AlertTitle>
          <AlertDescription>{coverageLine(data.cobertura)}</AlertDescription>
        </Alert>
      ) : (
        <>
          <div className={wrap} data-long-table>
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Hallazgos del informe</caption>
              <thead className="text-left text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className={th}>
                    Hallazgo
                  </th>
                  <th scope="col" className={th}>
                    Severidad
                  </th>
                  <th scope="col" className={th}>
                    Estado
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Importe observado
                  </th>
                  <th scope="col" className={th}>
                    Vence
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.hallazgos.map((item) => (
                  <tr key={item.id} className="border-b last:border-0">
                    <th scope="row" className="grid gap-1 px-3 py-2 text-left font-medium">
                      <Link href={`/bi-plus/hallazgos/${item.id}`} className="underline-offset-4 hover:underline">
                        {item.titulo}
                      </Link>
                      <span className="flex flex-wrap items-center gap-2 text-xs font-normal text-muted-foreground">
                        {item.regla} · {item.empresa ?? "Sin empresa"} <NatureBadge nature={item.naturaleza} />
                      </span>
                    </th>
                    <td className="px-3 py-2">
                      <SeverityBadge severity={item.severidad} />
                    </td>
                    <td className="px-3 py-2">{FINDING_STATUS_LABELS[item.estado]}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{item.importe_observado ? formatEurosExact(item.importe_observado) : "—"}</td>
                    <td className="px-3 py-2">{item.vence ? formatDate(item.vence) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[13px] text-muted-foreground">
            {data.total > data.hallazgos.length ? `Se muestran ${data.hallazgos.length} de ${data.total} hallazgos. ` : ""}
            {coverageLine(data.cobertura)}
          </p>
        </>
      )}
    </section>
  );
}

function Plan({ element, data }: { element: BiPlusElement; data: Extract<BiPlusData, { bloque: "plan" }> }) {
  const columns: SheetColumn[] = [{ label: "Acción" }, { label: "Estado" }, { label: "Prioridad" }, { label: "Responsable" }, { label: "Vence", type: "date" }, { label: "Neto anualizado", type: "number" }];
  const rows = data.acciones.map((item) => [item.titulo, ACTION_STATE_LABELS[item.estado], LEVEL_LABELS[item.prioridad], item.responsable, item.vence, item.cuantificacion.neto_anualizado]);
  return (
    <section className="grid gap-3" aria-label={element.titulo ?? "Plan de mejora"} data-bi-plus-block>
      <Heading
        element={element}
        fallback="Plan de mejora"
        lead="Acciones con su estado y su efecto previsto. El efecto previsto es una estimación, no un resultado."
        action={<Export name={`plan-${element.id}`} sheet="Plan" columns={columns} rows={rows} lines={[`Efecto previsto neto anualizado (sin solapes): ${formatEurosExact(data.cartera.previsto.neto_anualizado)}`, data.cartera.politica]} />}
      />
      {data.acciones.length === 0 ? (
        <Alert>
          <AlertTitle>No hay acciones en el plan</AlertTitle>
          <AlertDescription>
            Las acciones se crean desde un hallazgo o una recomendación.{" "}
            <Link href="/bi-plus/plan" className="font-medium text-foreground underline underline-offset-4">
              Ir al plan de mejora
            </Link>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <div className={wrap} data-long-table>
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Acciones del plan de mejora</caption>
              <thead className="text-left text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className={th}>
                    Acción
                  </th>
                  <th scope="col" className={th}>
                    Estado
                  </th>
                  <th scope="col" className={th}>
                    Prioridad
                  </th>
                  <th scope="col" className={th}>
                    Responsable
                  </th>
                  <th scope="col" className={th}>
                    Vence
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    Neto anualizado
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.acciones.map((item) => (
                  <tr key={item.id} className="border-b last:border-0">
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      <Link href={`/bi-plus/plan/${item.id}`} className="underline-offset-4 hover:underline">
                        {item.titulo}
                      </Link>
                    </th>
                    <td className="px-3 py-2">{ACTION_STATE_LABELS[item.estado]}</td>
                    <td className="px-3 py-2">{LEVEL_LABELS[item.prioridad]}</td>
                    <td className="px-3 py-2">{item.responsable ?? "Sin responsable"}</td>
                    <td className="px-3 py-2">{item.vence ? formatDate(item.vence) : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatEurosExact(item.cuantificacion.neto_anualizado)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[13px] text-muted-foreground">
            {data.total > data.acciones.length ? `Se muestran ${data.acciones.length} de ${data.total} acciones. ` : ""}
            Efecto previsto neto anualizado, sin contar solapes: {formatEurosExact(data.cartera.previsto.neto_anualizado)}.
          </p>
        </>
      )}
    </section>
  );
}

const FISCAL_STATE: Record<string, string> = { ...CONTROL_STATE_LABELS, sin_ejecutar: "Sin ejecutar" };

function FiscalReconciliation({ element, data }: { element: BiPlusElement; data: Extract<BiPlusData, { bloque: "conciliacion_fiscal" }> }) {
  const columns: SheetColumn[] = [{ label: "Control" }, { label: "Nombre" }, { label: "Resultado" }, { label: "Hallazgos abiertos", type: "number" }, { label: "Importe abierto", type: "number" }, { label: "Motivo" }];
  const rows = data.controles.map((item) => [item.regla, item.nombre, FISCAL_STATE[item.estado] ?? item.estado, String(item.hallazgos_abiertos), item.importe_abierto, item.motivo]);
  return (
    <section className="grid gap-3" aria-label={element.titulo ?? "Conciliación fiscal"} data-bi-plus-block>
      <Heading
        element={element}
        fallback="Conciliación fiscal"
        lead={`Libros contra lo declarado, ejercicio ${data.ejercicio}${data.empresa ? `, ${data.empresa}` : ""}. Un control sin concluir no es un control sin diferencias.`}
        action={<Export name={`conciliacion-fiscal-${element.id}`} sheet="Conciliación fiscal" columns={columns} rows={rows} lines={[`Ejercicio ${data.ejercicio}`, ...data.faltan.map((item) => `Falta: ${item.texto}`)]} />}
      />
      {data.controles.length === 0 ? (
        <Alert>
          <AlertTitle>No hay controles fiscales que conciliar</AlertTitle>
          <AlertDescription>Configura el perfil fiscal y carga las declaraciones para poder conciliarlas.</AlertDescription>
        </Alert>
      ) : (
        <div className={wrap} data-long-table>
          <table className="w-full min-w-[700px] text-sm">
            <caption className="sr-only">Controles fiscales y su resultado</caption>
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className={th}>
                  Control
                </th>
                <th scope="col" className={th}>
                  Resultado
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Hallazgos abiertos
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Importe abierto
                </th>
              </tr>
            </thead>
            <tbody>
              {data.controles.map((item) => (
                <tr key={item.regla} className="border-b last:border-0">
                  <th scope="row" className="grid gap-0.5 px-3 py-2 text-left font-normal">
                    <span>
                      <span className="font-medium">{item.regla}</span> · {item.nombre ?? "Control fiscal"}
                    </span>
                    {item.motivo ? <span className="text-xs text-muted-foreground">{item.motivo}</span> : null}
                  </th>
                  <td className="px-3 py-2">{FISCAL_STATE[item.estado] ?? item.estado}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{item.hallazgos_abiertos}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatEurosExact(item.importe_abierto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.faltan.length > 0 ? (
        <div className="rounded-xl border bg-card p-3 text-sm">
          <p className="font-medium">Lo que impide concluir</p>
          <ul className="mt-2 grid list-disc gap-1 pl-5">
            {data.faltan.map((item) => (
              <li key={item.id}>
                <Link href={item.enlace} className="underline underline-offset-4">
                  {item.texto}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function Limitations({ element, data }: { element: BiPlusElement; data: Extract<BiPlusData, { bloque: "limitaciones" }> }) {
  return (
    <section className="grid gap-3" aria-label={element.titulo ?? "Limitaciones"} data-bi-plus-block>
      <Heading element={element} fallback="Limitaciones" lead="Lo que este informe no puede decir y por qué." />
      <ul className="grid list-disc gap-1 rounded-xl border bg-card p-4 pl-8 text-sm">
        {data.avisos.map((notice) => (
          <li key={notice}>{notice}</li>
        ))}
      </ul>
      {data.sin_resultado.length > 0 ? (
        <div className="rounded-xl border bg-card p-3 text-sm">
          <p className="font-medium">Controles no probados</p>
          <ul className="mt-2 grid list-disc gap-1 pl-5">
            {data.sin_resultado.map((item) => (
              <li key={item.regla}>
                <span className="font-medium">{item.regla}</span> · {item.nombre}
                {item.motivo ? <span className="text-muted-foreground">: {item.motivo}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export const NARRATIVE_FOOTER = "Redactado por Claude solo con los resultados de este informe. Claude no calcula: la app comprueba cada afirmación (empresa, periodo, permisos, unidad y evidencia) antes de mostrarla y suprime la que no pasa.";

/** Cada evidencia citada, con enlace cuando lleva a una pantalla. */
function Evidence({ refs }: { refs: string[] }) {
  return (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-baseline">
      {refs.map((ref) => {
        const [kind, id] = ref.split(":");
        const href = kind === "hallazgo" ? `/bi-plus/hallazgos/${id}` : kind === "accion" ? `/bi-plus/plan/${id}` : null;
        const label = kind === "control" ? `Control ${id}` : kind === "hallazgo" ? `Hallazgo ${id}` : kind === "accion" ? `Acción ${id}` : ref === "cobertura" ? "Cobertura" : "Contexto";
        const className = "rounded-full border px-1.5 py-px text-[11px] text-muted-foreground";
        return href ? (
          <Link key={ref} href={href} className={`${className} underline-offset-2 hover:underline`}>
            {label}
          </Link>
        ) : (
          <span key={ref} className={className}>
            {label}
          </span>
        );
      })}
    </span>
  );
}

function Narrative({ element, data, slug }: { element: BiPlusElement; data: Extract<BiPlusData, { bloque: "narrativa" }>; slug: string }) {
  const saved = data.guardada;
  const content = saved?.contenido.narrativa;
  const suppressed = saved?.contenido.suprimidos ?? [];
  return (
    <section className="grid gap-3" aria-label={element.titulo ?? "Narrativa"} data-bi-plus-block>
      <Heading
        element={element}
        fallback="Narrativa"
        lead="Redactada por Claude solo con los resultados de este informe y verificada por la app antes de mostrarse."
        action={<NarrativeButton slug={slug} desde={data.alcance.desde} hasta={data.alcance.hasta} empresa={data.alcance.company ?? null} hasSaved={Boolean(saved)} disabled={data.hay_contenido ? undefined : "El informe no tiene resultados de BI+ sobre los que redactar."} />}
      />
      {!saved || !content ? (
        <Alert>
          <AlertTitle>Todavía no hay narrativa</AlertTitle>
          <AlertDescription>Se redacta cuando se pide, con los datos de este momento. Mientras tanto, las tablas de este informe son la fuente.</AlertDescription>
        </Alert>
      ) : (
        <div className="grid gap-4 rounded-xl border bg-card p-4 text-sm sm:p-5">
          <p className="text-xs text-muted-foreground">
            Redactada el {formatDateTime(saved.creado)}
            {saved.autor ? ` a petición de ${saved.autor}` : ""}, con datos a {saved.corte ? formatDate(saved.corte) : "una fecha sin sincronización"}.
          </p>
          {data.desfasada ? (
            <Alert variant="destructive">
              <AlertTitle>Narrativa desfasada</AlertTitle>
              <AlertDescription>Los datos del informe han cambiado desde que se redactó: esta narrativa ya no es la actual. Vuelve a redactarla antes de usarla.</AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-3">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Para la gerencia</h3>
            {content.gerencia.resumen ? (
              <p className="text-base leading-relaxed">
                {content.gerencia.resumen.texto}
                <Evidence refs={content.gerencia.resumen.evidencias} />
              </p>
            ) : (
              <p className="text-muted-foreground">No hay un resumen verificable.</p>
            )}
            {content.gerencia.puntos.length ? (
              <ol className="grid gap-2">
                {content.gerencia.puntos.map((point) => (
                  <li key={point.hecho} className="grid gap-1 rounded-md border p-3">
                    <p>
                      <span className="font-medium">Qué pasa: </span>
                      {point.hecho}
                    </p>
                    <p>
                      <span className="font-medium">Qué significa: </span>
                      {point.significado}
                    </p>
                    <p className="text-muted-foreground">
                      {point.abrir ? (
                        <>
                          Qué abrir:{" "}
                          <Link href={point.abrir} className="text-foreground underline underline-offset-4">
                            {point.abrir}
                          </Link>{" "}
                          ·{" "}
                        </>
                      ) : null}
                      Quién lo resuelve: {point.responsable ?? "sin responsable asignado"}
                      <Evidence refs={point.evidencias} />
                    </p>
                  </li>
                ))}
              </ol>
            ) : null}
            {content.gerencia.decision ? (
              <p className="rounded-md border-l-2 border-primary/60 bg-muted/40 px-3 py-2">
                <span className="font-medium">Decisión propuesta: </span>
                {content.gerencia.decision.texto}
                <Evidence refs={content.gerencia.decision.evidencias} />
              </p>
            ) : null}
          </div>
          {content.anexo.notas.length || content.anexo.limitaciones.length ? (
            <details className="rounded-md border p-3" open>
              <summary className="cursor-pointer text-xs font-semibold tracking-wide text-muted-foreground uppercase">Anexo para la asesoría</summary>
              <div className="mt-3 grid gap-3">
                {content.anexo.notas.length ? (
                  <ul className="list-disc space-y-1 pl-5">
                    {content.anexo.notas.map((note) => (
                      <li key={note.texto}>
                        {note.texto}
                        <Evidence refs={note.evidencias} />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {content.anexo.limitaciones.length ? (
                  <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
                    {content.anexo.limitaciones.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </details>
          ) : null}
          {suppressed.length ? (
            <div className="rounded-md border border-dashed p-3" role="note">
              <p className="font-medium">
                {suppressed.length === 1 ? "Se ha suprimido 1 afirmación" : `Se han suprimido ${suppressed.length} afirmaciones`} que no pasaron la verificación
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                {suppressed.map((item) => (
                  <li key={`${item.donde}-${item.motivo}`}>
                    {item.donde}: {item.motivo}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="border-t pt-3 text-xs text-muted-foreground">{NARRATIVE_FOOTER}</p>
        </div>
      )}
    </section>
  );
}

/** Un bloque de BI+ de un informe. Lo restringido no se pinta y un fallo queda dentro de su bloque. */
export function BiPlusBlockView({ element, result, slug = "" }: { element: BiPlusElement; result: BlockResult; slug?: string }) {
  if (result.bloque === "restringido") return null;
  if (result.bloque === "error") {
    return (
      <Alert variant="destructive">
        <AlertTitle>{element.titulo ?? "Bloque no disponible"}</AlertTitle>
        <AlertDescription>{result.mensaje}</AlertDescription>
      </Alert>
    );
  }
  switch (result.bloque) {
    case "contexto":
      return <Context element={element} data={result} />;
    case "cobertura":
      return <CoverageBlock element={element} data={result} />;
    case "hallazgos":
      return <Findings element={element} data={result} />;
    case "plan":
      return <Plan element={element} data={result} />;
    case "conciliacion_fiscal":
      return <FiscalReconciliation element={element} data={result} />;
    case "limitaciones":
      return <Limitations element={element} data={result} />;
    case "narrativa":
      return <Narrative element={element} data={result} slug={slug} />;
  }
}
