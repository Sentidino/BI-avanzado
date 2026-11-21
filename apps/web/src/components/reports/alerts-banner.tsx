import { BellRing } from "lucide-react";
import Link from "next/link";

import { alertStatuses } from "@/lib/alerts";
import { formatValue, type Unit } from "@/lib/format";
import { hasRole, type Role } from "@/lib/roles";

/** Avisos que se cumplen ahora. Solo los que el usuario puede ver: el valor se pide con su ámbito. */
export async function AlertsBanner({ tenantId, role }: { tenantId: string; role: Role }) {
  // Un fallo al comprobar los avisos no debe dejar al usuario sin su Resumen.
  const triggered = (await alertStatuses(tenantId, { onlyActive: true }).catch(() => [])).filter((alert) => alert.disparada);
  if (triggered.length === 0) return null;
  return (
    <section aria-label="Avisos" className="rounded-xl border border-destructive/40 bg-destructive/5 px-5 py-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <BellRing aria-hidden className="size-4 text-destructive" />
        {triggered.length === 1 ? "Hay un aviso que se cumple" : `Hay ${triggered.length} avisos que se cumplen`}
      </h2>
      <ul className="mt-2 grid gap-1.5 text-sm">
        {triggered.map((alert) => (
          <li key={alert.id}>
            <span className="font-medium">{alert.nombre}:</span> {alert.metricaNombre.toLowerCase()} está en{" "}
            <span className="tabular font-semibold">{formatValue(alert.valor, alert.unidad as Unit)}</span>,{" "}
            {alert.condicion === "menor" ? "por debajo de" : "por encima de"} {formatValue(alert.umbral, alert.unidad as Unit)}.
          </li>
        ))}
      </ul>
      {hasRole(role, "cliente_admin") ? (
        <Link href="/ajustes/alertas" className="mt-2 inline-block text-[13px] font-medium text-primary underline-offset-4 hover:underline">
          Gestionar avisos
        </Link>
      ) : null}
    </section>
  );
}
