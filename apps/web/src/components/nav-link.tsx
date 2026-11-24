"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

import { cn } from "@/lib/utils";

type Props = {
  /** Ruta que marca el enlace como activo (y sus subrutas). */
  href: string;
  /** Destino, si no es la propia ruta. */
  to?: string;
  /** Solo activo en esa ruta exacta, no en las que cuelgan de ella. */
  exact?: boolean;
  children: React.ReactNode;
};

function Item({ href, to, children, active }: Props & { active: boolean }) {
  return (
    <Link
      href={to ?? href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex h-8 shrink-0 items-center rounded-md px-2 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        active && "bg-secondary text-foreground",
      )}
    >
      {children}
    </Link>
  );
}

function Current(props: Props) {
  const pathname = usePathname();
  return <Item {...props} active={pathname === props.href || (!props.exact && pathname.startsWith(`${props.href}/`))} />;
}

/**
 * Enlace del menú principal: marca la página en la que estás. En las rutas con parámetros la
 * ruta no se conoce al prerenderizar, así que mientras tanto se pinta sin marcar.
 */
export function NavLink(props: Props) {
  return (
    <Suspense fallback={<Item {...props} active={false} />}>
      <Current {...props} />
    </Suspense>
  );
}
