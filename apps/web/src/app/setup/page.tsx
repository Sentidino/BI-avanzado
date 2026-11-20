import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

import { Brand } from "@/components/brand";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { countUsers } from "@/lib/users";

import { SetupForm } from "./setup-form";

export const metadata: Metadata = { title: "Instalación inicial" };

/** Solo existe mientras no haya ningún usuario y SETUP_TOKEN esté definida. */
async function Gate() {
  await connection();
  if (!process.env.SETUP_TOKEN || (await countUsers()) > 0) redirect("/login");
  return <SetupForm />;
}

export default function SetupPage() {
  return (
    <main className="grid flex-1 place-items-center px-4 py-12">
      <div className="grid w-full max-w-md gap-6">
        <Brand className="justify-self-center text-lg" />
        <Card>
          <CardHeader>
            <CardTitle>Instalación inicial</CardTitle>
            <CardDescription>
              Crea el primer administrador de este despliegue. Esta pantalla deja de existir en
              cuanto haya un usuario.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Suspense fallback={<p className="text-sm text-muted-foreground">Comprobando…</p>}>
              <Gate />
            </Suspense>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
