import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Sin permiso" };

export default function ForbiddenPage() {
  return (
    <div className="grid max-w-md gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">No tienes permiso para ver esto</h1>
      <p className="text-muted-foreground">
        Tu rol no da acceso a esta página. Si crees que es un error, pide a un administrador que
        revise tu cuenta.
      </p>
      <Button asChild className="justify-self-start">
        <Link href="/">Volver al inicio</Link>
      </Button>
    </div>
  );
}
