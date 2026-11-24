import { Download, ShieldCheck, ShieldQuestion, ShieldX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Button } from "@/components/ui/button";
import { databaseRegion, functionRegion, type Region } from "@/lib/privacy";
import { RETENTION } from "@/lib/retention";
import { hasRole } from "@/lib/roles";
import { requireRole } from "@/lib/session";
import { privacyContacts } from "@/lib/tenant-data";

import { ContactsForm, DeleteForm } from "./forms";

export const metadata: Metadata = { title: "Privacidad" };
// Borrar un cliente grande recalcula todo el modelo analítico.
export const maxDuration = 300;

function RegionRow({ label, region }: { label: string; region: Region }) {
  const Icon = region.eu === true ? ShieldCheck : region.eu === false ? ShieldX : ShieldQuestion;
  return (
    <div className="flex items-start gap-3 rounded-xl border bg-card p-4">
      <Icon aria-hidden className={region.eu === false ? "mt-0.5 size-5 text-destructive" : "mt-0.5 size-5 text-muted-foreground"} />
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-sm text-muted-foreground">
          {region.label}
          {region.eu === true ? " · dentro de la Unión Europea" : region.eu === false ? " · fuera de la Unión Europea" : " · sin comprobar"}
        </p>
      </div>
    </div>
  );
}

async function Settings() {
  const user = await requireRole("cliente_admin");
  const contacts = await privacyContacts(user.tenantId);
  const sentidino = hasRole(user.role, "sentidino_admin");
  return (
    <div className="grid gap-10">
      <section aria-labelledby="contactos" className="grid gap-4">
        <h2 id="contactos" className="text-xl font-semibold tracking-tight">Contactos</h2>
        <ContactsForm client={contacts?.clienteCorreo ?? ""} processor={contacts?.sentidinoCorreo ?? ""} canEditProcessor={sentidino} />
      </section>

      <section aria-labelledby="donde" className="grid gap-4">
        <h2 id="donde" className="text-xl font-semibold tracking-tight">Dónde están los datos</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <RegionRow label="Base de datos" region={databaseRegion(process.env.DATABASE_URL)} />
          <RegionRow label="Servidor de la aplicación" region={functionRegion(process.env.VERCEL_REGION)} />
        </div>
      </section>

      <section aria-labelledby="conservacion" className="grid gap-3">
        <h2 id="conservacion" className="text-xl font-semibold tracking-tight">Cuánto se guarda</h2>
        <ul className="grid max-w-[72ch] gap-1 text-sm text-muted-foreground">
          {Object.values(RETENTION).map((item) => (
            <li key={item.label}>
              <strong className="font-medium text-foreground">{item.label}:</strong> {item.months} meses. Después se borra solo.
            </li>
          ))}
          <li>
            <strong className="font-medium text-foreground">Copia de Odoo:</strong> mientras dure el servicio. Si algo se borra en Odoo, se borra aquí en la siguiente sincronización.
          </li>
        </ul>
        <p className="text-sm">
          <Link href="/privacidad" className="underline underline-offset-4">
            Ver la página de privacidad que pueden leer todos los usuarios
          </Link>
        </p>
      </section>

      <section aria-labelledby="exportar" className="grid gap-3">
        <h2 id="exportar" className="text-xl font-semibold tracking-tight">Exportar los datos</h2>
        <p className="max-w-[72ch] text-sm text-muted-foreground">
          Un archivo con todo lo que la app guarda de la empresa: usuarios, informes, métricas, avisos, plan de cuentas,
          auditoría, preguntas al asistente y sincronizaciones. No incluye contraseñas ni la clave de Odoo, ni la copia de la
          contabilidad, que ya está en vuestro Odoo.
        </p>
        <div>
          <Button variant="outline" asChild>
            <a href="/api/datos/exportar" download>
              <Download aria-hidden />
              Descargar los datos
            </a>
          </Button>
        </div>
      </section>

      {sentidino && contacts ? (
        <section aria-labelledby="borrar" className="grid gap-3 rounded-xl border border-destructive/40 p-5">
          <h2 id="borrar" className="text-xl font-semibold tracking-tight text-destructive">Borrar todos los datos del cliente</h2>
          <p className="max-w-[72ch] text-sm text-muted-foreground">
            Al terminar el contrato. Borra la copia de Odoo, los informes, los usuarios, la auditoría y el propio cliente, y no se
            puede deshacer. Descarga antes los datos si el cliente los quiere. Después hay que borrar el proyecto de Vercel y la
            base de datos de Neon, como explica la guía de operación.
          </p>
          <DeleteForm name={contacts.cliente} />
        </section>
      ) : null}
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-[-0.025em]">Privacidad</h1>
        <p className="mt-2 max-w-[68ch] text-muted-foreground">
          La empresa es la responsable de sus datos y Sentidiño los trata por encargo suyo. Aquí se configuran los contactos y se
          ejercen los derechos de acceso, portabilidad y borrado.
        </p>
      </header>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Settings />
      </Suspense>
    </div>
  );
}
