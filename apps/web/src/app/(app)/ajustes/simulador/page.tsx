import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { DashboardError } from "@/components/dashboard/states";
import { SimSettingsForm } from "@/components/simulador/settings-form";
import { attempt } from "@/lib/engine";
import { formatDateTime } from "@/lib/format";
import { requireRole } from "@/lib/session";
import { getSimSettingsForAdmin } from "@/lib/simulador";
import { listUsers } from "@/lib/users";

export const metadata: Metadata = { title: "Simulador" };

async function Settings() {
  const user = await requireRole("cliente_admin");
  const [loaded, users] = await Promise.all([attempt(getSimSettingsForAdmin(user.tenantId)), listUsers(user.tenantId)]);
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref="/ajustes/simulador" />;
  // El personal de Sentidiño ve todos los módulos para dar soporte: no cuenta como «activado» por el cliente.
  const active = users.filter((item) => item.active && item.role !== "sentidino_admin" && item.modules.includes("simulador"));
  return (
    <div className="grid gap-6">
      <section aria-labelledby="quien" className="grid gap-2 rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="quien" className="text-base font-semibold tracking-tight">
          Quién lo usa
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          El simulador no se da por rol: se activa persona a persona en{" "}
          <Link href="/ajustes/usuarios" className="font-medium text-foreground underline underline-offset-4">
            Usuarios
          </Link>
          . Quien solo ve la cartera de un comercial no puede usarlo, porque trabaja con los datos de toda la empresa. El personal de Sentidiño lo ve siempre, para poder dar soporte.
        </p>
        <p className="text-sm">
          {active.length === 0 ? "Ahora mismo no lo tiene activado nadie." : `Lo tienen activado ${active.length === 1 ? "1 persona" : `${active.length} personas`}: ${active.map((item) => item.name).join(", ")}.`}
        </p>
      </section>
      <section aria-labelledby="valores" className="grid gap-4 rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="valores" className="text-base font-semibold tracking-tight">
          Valores por defecto
        </h2>
        <SimSettingsForm settings={loaded.data} />
        <p className="text-[13px] text-muted-foreground">{loaded.data.actualizado ? `Última modificación: ${formatDateTime(loaded.data.actualizado)}.` : "Todavía no se han guardado: valen los valores por defecto."}</p>
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Simulador de gestión</h1>
        <p className="mt-1 max-w-[70ch] text-sm text-muted-foreground">Quién puede usarlo y cómo empiezan los planes nuevos. Nada del simulador cambia los datos reales ni Odoo.</p>
      </div>
      <Suspense fallback={null}>
        <Settings />
      </Suspense>
    </div>
  );
}
