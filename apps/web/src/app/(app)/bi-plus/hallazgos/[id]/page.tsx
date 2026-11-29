import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { FindingDetail } from "@/components/bi-plus/finding-detail";
import { FindingAssignForm } from "@/components/bi-plus/finding-assign-form";
import { FindingStateForm } from "@/components/bi-plus/finding-state-form";
import { DashboardError, DashboardSkeleton } from "@/components/dashboard/states";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getFinding } from "@/lib/bi-plus";
import { toFinding } from "@/lib/bi-plus-view";
import { attempt } from "@/lib/engine";
import { hasRole } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";
import { listUsers } from "@/lib/users";

export const metadata: Metadata = { title: "Hallazgo" };

async function Assign({ data, tenantId }: { data: Awaited<ReturnType<typeof getFinding>>; tenantId: string }) {
  const people = (await listUsers(tenantId)).filter((person) => person.active || person.id === data.responsable_id).map((person) => ({ id: person.id, nombre: person.name }));
  return <FindingAssignForm id={data.id} revision={data.revision} people={people} owner={data.responsable_id} due={data.vence} />;
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const user = await getCurrentUser();
  const loaded = await attempt(getFinding(user.tenantId, id));
  if (!loaded.ok) return <DashboardError message={loaded.error} retryHref={`/bi-plus/hallazgos/${id}`} />;
  const data = loaded.data;
  return (
    <div className="grid gap-6">
      {data.no_reaparece && data.estado !== "cerrado" ? (
        <Alert>
          <AlertTitle>No ha vuelto a salir en la última revisión</AlertTitle>
          <AlertDescription>
            El control que lo detectó se ha ejecutado de nuevo y ya no lo encuentra. Aun así no se da por resuelto solo: ciérralo cuando hayas comprobado la corrección.
          </AlertDescription>
        </Alert>
      ) : null}
      <FindingDetail finding={toFinding(data)} asPageTitle />
      {hasRole(user.role, "cliente_admin") && data.estado !== "cerrado" ? <Assign data={data} tenantId={user.tenantId} /> : null}
      {hasRole(user.role, "cliente_admin") ? (
        <FindingStateForm id={data.id} revision={data.revision} transitions={data.transiciones} closeWithoutReason={data.no_reaparece} />
      ) : null}
    </div>
  );
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="grid gap-4">
      <Link href="/bi-plus/hallazgos" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        ← Volver a los hallazgos
      </Link>
      <Suspense fallback={<DashboardSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}
