import { NavLink } from "@/components/nav-link";

/** Submenú del CRM. Cada página comprueba el módulo y la cartera al pedir los datos. */
export default function CrmLayout({ children }: LayoutProps<"/crm">) {
  return (
    <div className="grid gap-6">
      <nav aria-label="CRM" className="-mx-1 flex gap-1 overflow-x-auto border-b px-1 pb-3">
        <NavLink href="/crm/hoy">Acción de hoy</NavLink>
        <NavLink href="/crm" exact>
          Previsión
        </NavLink>
        <NavLink href="/crm/actividad">Actividad</NavLink>
        <NavLink href="/crm/contratacion">Contratación</NavLink>
      </nav>
      {children}
    </div>
  );
}
