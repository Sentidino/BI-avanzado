import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Brand } from "@/components/brand";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { safeInternalPath } from "@/lib/request";

import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Entrar" };

async function Form({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const { callbackUrl } = await searchParams;
  return <LoginForm callbackUrl={safeInternalPath(callbackUrl)} />;
}

function FormSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Cargando formulario">
      <div className="h-[58px] animate-pulse rounded-md bg-muted" />
      <div className="h-[58px] animate-pulse rounded-md bg-muted" />
      <div className="h-9 animate-pulse rounded-md bg-muted" />
    </div>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="grid flex-1 place-items-center px-4 py-12">
      <div className="grid w-full max-w-sm gap-6">
        <Brand className="justify-self-center text-lg" />
        <Card>
          <CardHeader>
            <CardTitle>Entrar</CardTitle>
            <CardDescription>Accede con el email y la contraseña de tu cuenta.</CardDescription>
          </CardHeader>
          <CardContent>
            {/* El hueco es un esqueleto y no un formulario: si fuera interactivo, lo escrito
                antes de llegar el formulario real se perdería al sustituirlo. */}
            <Suspense fallback={<FormSkeleton />}>
              <Form searchParams={searchParams} />
            </Suspense>
          </CardContent>
        </Card>
        <Link href="/privacidad" className="justify-self-center text-sm text-muted-foreground underline-offset-4 hover:underline">
          Privacidad
        </Link>
      </div>
    </main>
  );
}
