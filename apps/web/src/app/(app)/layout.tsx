import { cookies } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";

import { Breadcrumb } from "@/components/app-shell/breadcrumb";
import { CompanySwitcher } from "@/components/app-shell/company-switcher";
import { MobileNav } from "@/components/app-shell/mobile-nav";
import { SidebarFrame } from "@/components/app-shell/sidebar-frame";
import { UserMenu } from "@/components/app-shell/user-menu";
import { AssistantPanel } from "@/components/assistant/panel";
import { AssistantProvider } from "@/components/assistant/provider";
import { Brand } from "@/components/brand";
import { accentCss, getBrand } from "@/lib/brand";
import { companyChoice } from "@/lib/company";
import { navFor, SIDEBAR_COOKIE } from "@/lib/nav";
import { ROLE_LABELS } from "@/lib/roles";
import { getCurrentUser } from "@/lib/session";

import { chooseCompany, logout } from "./actions";

/** Marca del cliente: nombre, logotipo y color de acento. Plegado el menú, solo el logotipo. */
async function TenantBrand({ compact = false }: { compact?: boolean }) {
  const user = await getCurrentUser();
  const brand = await getBrand(user.tenantId);
  return (
    <Link href="/" title="Ir al inicio" className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
      {brand.color ? <style>{accentCss(brand.color)}</style> : null}
      <Brand name={brand.name} logo={brand.logo} compact={compact} />
    </Link>
  );
}

/** Menú lateral de escritorio, con los módulos del usuario. Las páginas y el motor lo comprueban de nuevo. */
async function Sidebar() {
  const [user, jar] = await Promise.all([getCurrentUser(), cookies()]);
  const collapsed = jar.get(SIDEBAR_COOKIE)?.value === "plegado";
  return <SidebarFrame groups={navFor(user)} initiallyCollapsed={collapsed} brand={<TenantBrand compact={collapsed} />} />;
}

async function TopbarStart() {
  const user = await getCurrentUser();
  const groups = navFor(user);
  return (
    <>
      <div className="flex items-center gap-2 lg:hidden">
        <MobileNav groups={groups} brand={<TenantBrand />} />
        <TenantBrand />
      </div>
      <Breadcrumb groups={groups} />
    </>
  );
}

/** Selector de empresa. Si el motor no responde, la cabecera sigue en pie sin él. */
async function TopbarCompany() {
  const user = await getCurrentUser();
  const choice = await companyChoice(user.tenantId).catch(() => null);
  if (!choice) return null;
  return <CompanySwitcher companies={choice.companies.map(({ id, nombre }) => ({ id, nombre }))} value={choice.value} choose={chooseCompany} />;
}

async function TopbarUser() {
  const user = await getCurrentUser();
  return <UserMenu name={user.name} email={user.email} role={ROLE_LABELS[user.role]} logout={logout} />;
}

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <AssistantProvider>
      {/* Con teclado, lo primero es poder saltarse el menú. */}
      <a
        href="#contenido"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Saltar al contenido
      </a>
      <div className="flex min-h-dvh">
        <Suspense fallback={<aside className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r bg-sidebar lg:block" />}>
          <Sidebar />
        </Suspense>
        <div className="flex min-w-0 flex-1 flex-col">
          <header data-topbar className="material sticky top-0 z-30 border-b">
            <div className="mx-auto flex h-14 w-full max-w-7xl items-center justify-between gap-3 px-4 lg:px-8">
              <Suspense fallback={<Brand className="lg:hidden" />}>
                <TopbarStart />
              </Suspense>
              <div className="ml-auto flex items-center gap-2">
                <Suspense fallback={null}>
                  <TopbarCompany />
                </Suspense>
                <Suspense fallback={<div className="h-9 w-24 animate-pulse rounded-md bg-muted" />}>
                  <TopbarUser />
                </Suspense>
              </div>
            </div>
          </header>
          <main id="contenido" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 outline-none lg:px-8 lg:py-8">{children}</main>
        </div>
      </div>
      <Suspense fallback={null}>
        <AssistantPanel />
      </Suspense>
    </AssistantProvider>
  );
}
