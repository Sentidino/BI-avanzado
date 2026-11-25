"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useState } from "react";

import { SIDEBAR_COOKIE, type NavGroup } from "@/lib/nav";
import { cn } from "@/lib/utils";

import { SidebarNav } from "./sidebar-nav";

/**
 * Menú lateral de escritorio. Plegado o desplegado se guarda en una cookie de interfaz, para que
 * el servidor lo pinte ya como estaba y no dé un salto al cargar.
 */
export function SidebarFrame({ groups, initiallyCollapsed, brand }: { groups: NavGroup[]; initiallyCollapsed: boolean; brand: React.ReactNode }) {
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "plegado" : "abierto"}; path=/; max-age=31536000; samesite=lax`;
  }
  return (
    <aside
      data-sidebar
      data-collapsed={collapsed ? "" : undefined}
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground transition-[width] duration-200 lg:flex",
        collapsed ? "w-16" : "w-60",
      )}
    >
      <div className={cn("flex h-14 items-center border-b px-4", collapsed && "justify-center px-0")}>{brand}</div>
      <div className={cn("flex-1 overflow-y-auto py-4", collapsed ? "px-2" : "px-3")}>
        <SidebarNav groups={groups} collapsed={collapsed} />
      </div>
      <div className={cn("border-t p-2", collapsed && "flex justify-center")}>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Desplegar el menú" : "Plegar el menú"}
          title={collapsed ? "Desplegar el menú" : "Plegar el menú"}
          className="press flex h-9 items-center gap-2 rounded-md px-2.5 text-sm text-sidebar-muted outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {collapsed ? <PanelLeftOpen aria-hidden className="size-4" /> : <PanelLeftClose aria-hidden className="size-4" />}
          {collapsed ? null : <span>Plegar</span>}
        </button>
      </div>
    </aside>
  );
}
