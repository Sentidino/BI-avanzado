import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { Brand } from "@/components/brand";
import { EngineError } from "@/lib/engine";
import { databaseRegion, functionRegion } from "@/lib/privacy";
import { RETENTION } from "@/lib/retention";
import { copiedModels, privacyContacts, type CopiedModel } from "@/lib/tenant-data";

export const metadata: Metadata = { title: "Privacidad" };

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-3">
      <h2 id={id} className="text-xl font-semibold tracking-tight">
        {title}
      </h2>
      <div className="grid max-w-[72ch] gap-3 leading-relaxed text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground">{children}</div>
    </section>
  );
}

async function Contacts() {
  // Se leen en cada visita: un cambio de contacto tiene que verse sin volver a desplegar.
  await connection();
  const contacts = await privacyContacts();
  const client = contacts?.cliente ?? "La empresa que te ha dado acceso";
  return (
    <Section id="quien" title="Quién trata los datos">
      <p>
        <strong>{client}</strong> es la responsable del tratamiento: decide qué datos de su Odoo se analizan y quién los ve.
        <strong> Sentidiño Soluciones</strong> presta el servicio y trata los datos solo por encargo suyo.
      </p>
      <p>
        Para pedir acceso, rectificación, borrado o una copia de tus datos, escribe a{" "}
        {contacts?.clienteCorreo ? <a className="underline underline-offset-4" href={`mailto:${contacts.clienteCorreo}`}>{contacts.clienteCorreo}</a> : <strong>la persona administradora de la empresa</strong>}
        {contacts?.sentidinoCorreo ? (
          <>
            {" "}con copia a <a className="underline underline-offset-4" href={`mailto:${contacts.sentidinoCorreo}`}>{contacts.sentidinoCorreo}</a>
          </>
        ) : null}
        .
      </p>
    </Section>
  );
}

function Models({ models }: { models: CopiedModel[] }) {
  return (
    <ul className="grid gap-2">
      {models.map((model) => (
        <li key={model.modelo}>
          <details className="rounded-lg border bg-card px-4 py-2.5">
            <summary className="cursor-pointer text-sm font-medium text-foreground">
              {model.nombre} <span className="font-normal text-muted-foreground">· {model.modelo}</span>
            </summary>
            <p className="mt-2 text-sm">{model.campos.map((field) => field.campo).join(", ")}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}

async function Copied() {
  await connection();
  let models: CopiedModel[] | null = null;
  try {
    models = await copiedModels();
  } catch (error) {
    if (!(error instanceof EngineError)) throw error;
  }
  return (
    <Section id="que" title="Qué datos se copian de Odoo">
      <p>
        La app lee de Odoo y nunca escribe en él. Copia solo lo necesario para los informes: contabilidad, facturas, pedidos,
        existencias, oportunidades y los datos de contacto de clientes y proveedores (nombre, NIF, dirección y comercial asignado).
        De los mensajes de las oportunidades solo se copian la fecha, el tipo y el autor: nunca el asunto ni el contenido.
      </p>
      {models ? <Models models={models} /> : <p>La lista detallada no se puede cargar ahora mismo. Inténtalo más tarde.</p>}
    </Section>
  );
}

async function Where() {
  // La región es la del servidor que atiende, no la de la máquina que compiló la app.
  await connection();
  const db = databaseRegion(process.env.DATABASE_URL);
  const fn = functionRegion(process.env.VERCEL_REGION);
  return (
    <Section id="donde" title="Dónde se guardan y quién más interviene">
      <p>
        <strong>Base de datos:</strong> {db.label}. <strong>Servidor de la aplicación:</strong> {fn.label}. Cada empresa tiene su
        propia base de datos, separada de las demás.
      </p>
      <ul className="grid list-disc gap-1 pl-5">
        <li>
          <strong>Vercel</strong> aloja la aplicación.
        </li>
        <li>
          <strong>Neon</strong> aloja la base de datos.
        </li>
        <li>
          <strong>Anthropic</strong> (Claude) responde a las preguntas del asistente y ayuda a crear informes. Recibe la pregunta y
          las cifras que el motor calcula para responderla, no la copia de Odoo. Si pides la narrativa de un informe de BI+,
          recibe los resultados de ese informe que tu usuario puede ver: controles, hallazgos con su título y el nombre de su
          responsable, y acciones del plan.
        </li>
      </ul>
      <p>La clave de acceso a Odoo se guarda cifrada y no se muestra nunca. Las contraseñas se guardan cifradas con bcrypt.</p>
    </Section>
  );
}

function Retention() {
  return (
    <Section id="cuanto" title="Cuánto tiempo se guardan">
      <ul className="grid list-disc gap-1 pl-5">
        {Object.values(RETENTION).map((item) => (
          <li key={item.label}>
            <strong>{item.label}:</strong> {item.months} meses.
          </li>
        ))}
        <li>
          <strong>Copia de Odoo, usuarios e informes:</strong> mientras dure el servicio. Al terminar, se borran por completo.
        </li>
      </ul>
      <p>El registro de auditoría anota quién entra, qué informes consulta o exporta y qué cambia, para proteger los datos de la empresa.</p>
    </Section>
  );
}

export default function PrivacyPage() {
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-10 px-4 py-12">
      <header className="grid gap-4">
        <Brand className="text-lg" />
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Privacidad</h1>
        <p className="max-w-[68ch] text-muted-foreground">Qué datos usa esta aplicación de business intelligence, dónde están y cómo ejercer tus derechos.</p>
      </header>
      <Suspense fallback={<div className="h-28 animate-pulse rounded-xl bg-muted" />}>
        <Contacts />
      </Suspense>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-muted" />}>
        <Copied />
      </Suspense>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-muted" />}>
        <Where />
      </Suspense>
      <Retention />
      <p className="text-sm">
        <Link href="/login" className="underline underline-offset-4">
          Volver a la entrada
        </Link>
      </p>
    </main>
  );
}
