import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ActionForm } from "@/components/bi-plus/action-form";
import { PageHeader } from "@/components/dashboard/states";
import { requireModuleData } from "@/lib/scope";
import { requireRole } from "@/lib/session";
import { listUsers } from "@/lib/users";

export const metadata: Metadata = { title: "Nueva acción" };

async function New() {
  const user = await requireRole("cliente_admin");
  await requireModuleData("bi_plus");
  const people = (await listUsers(user.tenantId)).filter((person) => person.active).map((person) => ({ id: person.id, nombre: person.name }));
  return <ActionForm people={people} />;
}

export default function Page() {
  return (
    <div className="grid gap-6">
      <Link href="/bi-plus/plan" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
        ← Volver al plan de mejora
      </Link>
      <PageHeader title="Nueva acción" lead="Describe el problema, lo que se hará y cuánto se espera ganar. La cuantificación la calcula el motor al guardar." />
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <New />
      </Suspense>
    </div>
  );
}
