"use client";

import { ChevronRight } from "lucide-react";
import { usePathname } from "next/navigation";

import { isActive, type NavGroup } from "@/lib/nav";

/** Dónde estás: módulo y página. Solo en escritorio; en móvil lo dice el menú. */
export function Breadcrumb({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  for (const group of groups) {
    const item = group.items.find((candidate) => isActive(candidate, pathname));
    if (item) {
      return (
        <nav aria-label="Estás en" className="hidden items-center gap-1.5 text-sm lg:flex">
          <span className="text-muted-foreground">{group.label}</span>
          <ChevronRight aria-hidden className="size-3.5 text-muted-foreground/70" />
          <span aria-current="page" className="font-medium">
            {item.label}
          </span>
        </nav>
      );
    }
  }
  return null;
}
