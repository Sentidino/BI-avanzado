import Link from "next/link";
import { Suspense } from "react";

import { AssistantPanel } from "@/components/assistant/panel";
import { AssistantProvider } from "@/components/assistant/provider";
import { Brand } from "@/components/brand";
import { NavLink } from "@/components/nav-link";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Button } from "@/components/ui/button";
import { accentCss, getBrand } from "@/lib/brand";
import { hasRole, ROLE_LABELS } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

import { logout } from "./actions";

async function UserMenu() {
  const user = await getCurrentUser();
  return (
    <div className="flex items-center gap-3">
      {/* El menú ocupa todo el ancho: quién ha entrado se dice en el botón de salir. */}
      <form action={logout}>
        <Button type="submit" variant="outline" size="sm" title={`${user.name} · ${ROLE_LABELS[user.role]} · ${user.email}`}>
          Salir
        </Button>
      </form>
    </div>
  );
}

/** Marca del cliente: nombre, logotipo y color de acento. */
async function TenantBrand() {
  const user = await getCurrentUser();
  const brand = await getBrand(user.tenantId);
  return (
    <>
      {brand.color ? <style>{accentCss(brand.color)}</style> : null}
      <Brand name={brand.name} logo={brand.logo} />
    </>
  );
}

function FinanceLinks() {
  return (
    <>
      <NavLink href="/resumen">Resumen</NavLink>
      <NavLink href="/resultados">Resultados</NavLink>
      <NavLink href="/tesoreria">Tesorería</NavLink>
      <NavLink href="/clientes">Clientes</NavLink>
      <NavLink href="/ventas">Ventas</NavLink>
      <NavLink href="/compras">Compras</NavLink>
      <NavLink href="/informes">Informes</NavLink>
      <NavLink href="/previsiones">Previsiones</NavLink>
    </>
  );
}

/** Menú según los módulos del usuario. Las páginas y el motor vuelven a comprobarlo. */
async function ModuleLinks() {
  const user = await getCurrentUser();
  return (
    <>
      {user.modules.includes("finanzas") ? <FinanceLinks /> : null}
      {user.modules.includes("crm") ? <NavLink href="/crm">CRM</NavLink> : null}
      {user.modules.length ? <NavLink href="/preguntar">Preguntar</NavLink> : null}
    </>
  );
}

/** Ajustes: solo para administradores. Cada página vuelve a comprobar el rol. */
async function AdminLinks() {
  const user = await getCurrentUser();
  if (!hasRole(user.role, "cliente_admin")) return null;
  return (
    <>
      <NavLink href="/ajustes" to="/ajustes/datos">
        Ajustes
      </NavLink>
    </>
  );
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AssistantProvider>
      <header className="material z-30 border-b xl:sticky xl:top-0">
        <div className="mx-auto flex min-h-14 w-full max-w-7xl flex-wrap items-center sm:flex-nowrap justify-between gap-x-4 px-4 pt-2 sm:py-0">
          {/* En móvil la navegación baja a su propia fila, con desplazamiento lateral. */}
          <div className="contents sm:flex sm:min-w-0 sm:items-center sm:gap-3">
            <Link href="/" title="Ir al inicio">
              <Suspense fallback={<Brand />}>
                <TenantBrand />
              </Suspense>
            </Link>
            <nav
              aria-label="Principal"
              className="order-last -mx-2 flex w-[calc(100%+1rem)] items-center gap-0.5 overflow-x-auto py-1 text-sm sm:order-none sm:mx-0 sm:w-auto sm:min-w-0 sm:py-0"
            >
              {/* Mientras llega el usuario se pintan los enlaces de Finanzas, que ve casi todo el mundo. */}
              <Suspense fallback={<FinanceLinks />}>
                <ModuleLinks />
              </Suspense>
              <Suspense fallback={null}>
                <AdminLinks />
              </Suspense>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <ThemeSwitcher />
            <Suspense fallback={<div className="h-8 w-14 animate-pulse rounded-md bg-muted" />}>
              <UserMenu />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8">{children}</main>
      <Suspense fallback={null}>
        <AssistantPanel />
      </Suspense>
    </AssistantProvider>
  );
}
