import Link from "next/link";
import { Suspense } from "react";

import { Brand } from "@/components/brand";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Button } from "@/components/ui/button";
import { hasRole, ROLE_LABELS } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

import { logout } from "./actions";

async function UserMenu() {
  const user = await getCurrentUser();
  return (
    <div className="flex items-center gap-3">
      <div className="hidden text-right text-sm leading-tight md:block" title={user.email}>
        <div className="font-medium">{user.name}</div>
        <div className="text-muted-foreground">{ROLE_LABELS[user.role]}</div>
      </div>
      <form action={logout}>
        <Button type="submit" variant="outline" size="sm">
          Salir
        </Button>
      </form>
    </div>
  );
}

/** Enlaces que solo ven los administradores. La página vuelve a comprobar el rol. */
async function AdminLinks() {
  const user = await getCurrentUser();
  if (!hasRole(user.role, "cliente_admin")) return null;
  return (
    <>
      <Button asChild variant="ghost" size="sm">
        <Link href="/ajustes/conexion">Conexión</Link>
      </Button>
      <Button asChild variant="ghost" size="sm">
        <Link href="/ajustes/datos">Datos</Link>
      </Button>
      <Button asChild variant="ghost" size="sm">
        <Link href="/ajustes/plan-de-cuentas">Plan de cuentas</Link>
      </Button>
    </>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <header className="border-b bg-card">
        <div className="mx-auto flex min-h-14 w-full max-w-6xl flex-wrap items-center justify-between gap-x-4 px-4 pt-2 sm:py-0">
          {/* En móvil la navegación baja a su propia fila, con desplazamiento lateral. */}
          <div className="contents sm:flex sm:items-center sm:gap-6">
            <Link href="/" aria-label="Inicio">
              <Brand />
            </Link>
            <nav
              aria-label="Principal"
              className="order-last -mx-2 flex w-[calc(100%+1rem)] items-center gap-1 overflow-x-auto py-1 text-sm sm:order-none sm:mx-0 sm:w-auto sm:py-0"
            >
              <Button asChild variant="ghost" size="sm">
                <Link href="/informes/flujo-de-caja-libre">Flujo de caja</Link>
              </Button>
              <Button asChild variant="ghost" size="sm">
                <Link href="/estado">Estado</Link>
              </Button>
              <Suspense fallback={null}>
                <AdminLinks />
              </Suspense>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <ThemeSwitcher />
            <Suspense fallback={<div className="h-8 w-40 animate-pulse rounded-md bg-muted" />}>
              <UserMenu />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">{children}</main>
    </>
  );
}
