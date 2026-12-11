"use client";

import {
  Activity,
  BarChart3,
  ChartSpline,
  CalendarCheck,
  ClipboardList,
  Gauge,
  FileSearch,
  FileText,
  Handshake,
  Landmark,
  LayoutDashboard,
  LayoutPanelTop,
  ListChecks,
  type LucideIcon,
  SlidersHorizontal,
  Megaphone,
  Package,
  Receipt,
  Repeat,
  PhoneCall,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  HeartPulse,
  Lightbulb,
  UserSearch,
  GitCompareArrows,
  Stethoscope,
  Target,
  Medal,
  FolderKanban,
  BellRing,
  Trophy,
  TrendingUp,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Tooltip } from "radix-ui";

import { isActive, type NavGroup, type NavIcon, type NavItem } from "@/lib/nav";
import { cn } from "@/lib/utils";

const ICONS: Record<NavIcon, LucideIcon> = {
  resumen: LayoutDashboard,
  mi_dashboard: LayoutPanelTop,
  resultados: BarChart3,
  tesoreria: Landmark,
  clientes: Users,
  ventas: ShoppingCart,
  compras: Package,
  informes: FileText,
  previsiones: TrendingUp,
  analisis: ChartSpline,
  hoy: ListChecks,
  prevision: Target,
  actividad: Activity,
  contratacion: Handshake,
  suscripciones: Repeat,
  llamada: PhoneCall,
  linkedin: Megaphone,
  preguntar: Sparkles,
  ajustes: Settings,
  auditoria: ShieldCheck,
  hallazgos: FileSearch,
  diagnostico: Stethoscope,
  situacion: HeartPulse,
  recomendaciones: Lightbulb,
  escenarios: GitCompareArrows,
  buscar_cliente: UserSearch,
  ranking_clientes: Medal,
  proyectos: FolderKanban,
  alertas_proyectos: BellRing,
  plan: ClipboardList,
  fiscal: Receipt,
  cierre: CalendarCheck,
  ganadas: Trophy,
  velocidad: Gauge,
  simulador: SlidersHorizontal,
};

function Item({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = ICONS[item.icon];
  const link = (
    <Link
      href={item.to ?? item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/item relative flex h-9 items-center gap-3 rounded-md px-2.5 text-sm font-medium text-sidebar-muted transition-colors outline-none",
        "hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        active && "bg-sidebar-accent text-sidebar-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      {/* Marca de la página actual: una barra fina del color de acento, no solo un fondo. */}
      {active ? <span aria-hidden className="absolute inset-y-2 -left-2 w-0.5 rounded-full bg-primary" /> : null}
      <Icon aria-hidden className={cn("size-4 shrink-0", active ? "text-primary" : "text-sidebar-muted group-hover/item:text-sidebar-foreground")} />
      <span className={cn("truncate", collapsed && "sr-only")}>{item.label}</span>
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{link}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content side="right" sideOffset={10} className="pop z-50 rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-md">
          {item.label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/** Enlaces del menú agrupados por módulo. Plegado, solo iconos con su nombre al pasar por encima. */
export function SidebarNav({
  groups,
  collapsed = false,
  label = "Principal",
  onNavigate,
}: {
  groups: NavGroup[];
  collapsed?: boolean;
  label?: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <Tooltip.Provider delayDuration={200}>
      <nav aria-label={label} className="grid gap-5">
        {groups.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`menu-${label}-${group.id}`} className="grid gap-0.5">
            <p
              id={`menu-${label}-${group.id}`}
              className={cn("mb-1 px-2.5 text-[11px] font-semibold tracking-wide text-sidebar-muted uppercase", collapsed && "sr-only")}
            >
              {group.label}
            </p>
            {group.items.map((item) => (
              <Item key={item.href} item={item} active={isActive(item, pathname)} collapsed={collapsed} onNavigate={onNavigate} />
            ))}
          </div>
        ))}
      </nav>
    </Tooltip.Provider>
  );
}
