import { NatureBadge, SeverityBadge } from "@/components/bi-plus/badges";
import { CONFIDENCE_LABELS, FINDING_STATUS_LABELS, type Confidence, type FindingStatus, type Nature, type Severity } from "@/lib/bi-plus-labels";
import { formatDate, formatDateTime, formatEurosExact } from "@/lib/format";

/** Hallazgo tal como lo devolverá el motor (fase 03). Importes como cadena decimal exacta. */
export type Finding = {
  id: string;
  regla: string;
  reglaNombre: string;
  titulo: string;
  empresa: string;
  naturaleza: Nature;
  severidad: Severity;
  confianza: Confidence;
  estado: FindingStatus;
  importeObservado: string | null;
  /** Impacto confirmado por revisión; null si aún no se ha confirmado. */
  impactoConfirmado: string | null;
  responsable: string | null;
  vence: string | null;
  hechos: string[];
  hipotesis: string[];
  faltaEvidencia: string[];
  evidencia: { modelo: string; referencia: string | null; fecha: string | null; importe: string | null }[];
  impacto: { dimension: "Resultado" | "Balance" | "Caja" | "Impuestos"; importe: string | null; nota: string }[];
  propuesta: string;
  pruebaCierre: string;
  cronologia: { fecha: string; quien: string; que: string }[];
};

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function List({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid list-disc gap-1 pl-5 text-sm">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

const money = (value: string | null) => (value === null ? "No evaluable" : formatEurosExact(value));

/** Ficha de un hallazgo: qué es, de dónde sale, cuánto importa y cómo se cierra. */
export function FindingDetail({ finding, asPageTitle = false }: { finding: Finding; asPageTitle?: boolean }) {
  // En su propia página el título del hallazgo es el título de la página (h1); incrustado en otra, h2.
  const Title = asPageTitle ? "h1" : "h2";
  return (
    <article aria-labelledby={`hallazgo-${finding.id}`} className="grid gap-6 rounded-xl border bg-card p-5 sm:p-6">
      <header className="grid gap-3">
        <p className="text-[13px] text-muted-foreground">
          {finding.regla} · {finding.reglaNombre} · {finding.empresa}
        </p>
        <Title id={`hallazgo-${finding.id}`} className="text-xl font-semibold tracking-tight">
          {finding.titulo}
        </Title>
        <div className="flex flex-wrap gap-2">
          <NatureBadge nature={finding.naturaleza} />
          <SeverityBadge severity={finding.severidad} />
          <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
            Confianza {CONFIDENCE_LABELS[finding.confianza].toLowerCase()}
          </span>
          <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{FINDING_STATUS_LABELS[finding.estado]}</span>
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted-foreground">Importe observado</dt>
            <dd className="font-medium tabular-nums">{money(finding.importeObservado)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Impacto confirmado</dt>
            <dd className="font-medium tabular-nums">{finding.impactoConfirmado === null ? "Pendiente de revisión" : formatEurosExact(finding.impactoConfirmado)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Responsable</dt>
            <dd className="font-medium">{finding.responsable ?? "Sin asignar"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Vence</dt>
            <dd className="font-medium">{finding.vence ? formatDate(finding.vence) : "Sin fecha"}</dd>
          </div>
        </dl>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Block title="Hechos comprobados">
          <List items={finding.hechos} empty="Ninguno todavía." />
        </Block>
        <Block title="Explicaciones alternativas">
          <List items={finding.hipotesis} empty="Ninguna." />
        </Block>
      </div>

      <Block title="Evidencia">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <caption className="sr-only">Evidencia del hallazgo</caption>
            <thead className="text-left text-muted-foreground">
              <tr className="border-b">
                <th className="py-2 pr-4 font-medium">Origen</th>
                <th className="py-2 pr-4 font-medium">Referencia</th>
                <th className="py-2 pr-4 font-medium">Fecha</th>
                <th className="py-2 text-right font-medium">Importe</th>
              </tr>
            </thead>
            <tbody>
              {finding.evidencia.map((item, index) => (
                <tr key={`${item.modelo}-${item.referencia}-${index}`} className="border-b last:border-0">
                  <td className="py-2 pr-4">{item.modelo}</td>
                  <td className="py-2 pr-4">{item.referencia ?? "—"}</td>
                  <td className="py-2 pr-4">{item.fecha ? formatDate(item.fecha) : "—"}</td>
                  <td className="py-2 text-right tabular-nums">{money(item.importe)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {finding.faltaEvidencia.length ? (
          <p className="text-sm text-muted-foreground">Falta: {finding.faltaEvidencia.join("; ")}.</p>
        ) : null}
      </Block>

      <Block title="Impacto por estado financiero">
        <p className="text-[13px] text-muted-foreground">Cada efecto por separado: no se suman, porque pueden solaparse.</p>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          {finding.impacto.map((item) => (
            <div key={item.dimension} className="rounded-lg border p-3">
              <dt className="text-muted-foreground">{item.dimension}</dt>
              <dd className="font-medium tabular-nums">{item.importe === null ? "Sin efecto" : formatEurosExact(item.importe)}</dd>
              <dd className="mt-1 text-[13px] text-muted-foreground">{item.nota}</dd>
            </div>
          ))}
        </dl>
      </Block>

      <div className="grid gap-6 lg:grid-cols-2">
        <Block title="Propuesta (nada se hace en Odoo desde la app)">
          <p className="text-sm">{finding.propuesta}</p>
        </Block>
        <Block title="Prueba de cierre">
          <p className="text-sm">{finding.pruebaCierre}</p>
        </Block>
      </div>

      <Block title="Cronología">
        <ol className="grid gap-2 text-sm">
          {finding.cronologia.map((event, index) => (
            <li key={`${event.fecha}-${index}`} className="flex flex-wrap gap-x-3">
              <span className="text-muted-foreground tabular-nums">{formatDateTime(event.fecha)}</span>
              <span className="font-medium">{event.quien}</span>
              <span>{event.que}</span>
            </li>
          ))}
        </ol>
      </Block>
    </article>
  );
}
