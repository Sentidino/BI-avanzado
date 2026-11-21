"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

/** Enlace del menú principal: marca la página en la que estás. */
export function NavLink({
  href,
  to,
  children,
}: {
  /** Ruta que marca el enlace como activo (y sus subrutas). */
  href: string;
  /** Destino, si no es la propia ruta. */
  to?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={to ?? href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex h-8 shrink-0 items-center rounded-md px-2.5 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        active && "bg-secondary text-foreground",
      )}
    >
      {children}
    </Link>
  );
}
